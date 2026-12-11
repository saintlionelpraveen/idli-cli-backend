import base64
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import subprocess
import tempfile
import time
import urllib.request
from datetime import timedelta
import frappe
from frappe import _
from frappe.utils import get_datetime, now_datetime
from idli_cli.api.auth import (
    _create_frappe_user,
    _issue_session,
    _user_role,
    cli_logout,
    cli_register_api,
    get_token_from_request,
)
from idli_cli.services.quotas import (
    count_user_active_apps,
    delete_user_quota,
    get_all_quota_rows,
    get_default_quota,
    get_user_quota,
    set_user_quota,
    sync_saas_gateway_prune,
    sync_user_k8s_resource_quotas,
)
from idli_cli.services.teleport import TeleportM2MService, tenant_user_id

VALID_ACTIONS = {"scale", "stop", "start", "restart", "delete"}


def _parse_cpu_m(val) -> int:
    """Parse Kubernetes CPU string ('500m', '250000000n', '2', '0.5') into millicores."""
    s = str(val or "").strip()
    if not s:
        return 0
    try:
        if s.endswith("n"):
            return int(round(float(s[:-1]) / 1_000_000.0))
        if s.endswith("u"):
            return int(round(float(s[:-1]) / 1_000.0))
        if s.endswith("m"):
            return int(round(float(s[:-1])))
        return int(round(float(s) * 1000.0))
    except Exception:
        return 0


def _parse_mem_mi(val) -> int:
    """Parse Kubernetes memory string ('384Mi', '2Gi', '1024Ki', bytes) into MiB."""
    s = str(val or "").strip()
    if not s:
        return 0
    try:
        units = {
            "Ki": 1.0 / 1024.0,
            "Mi": 1.0,
            "Gi": 1024.0,
            "Ti": 1024.0 * 1024.0,
            "K": 1000.0 / (1024.0 * 1024.0),
            "M": (1000.0 * 1000.0) / (1024.0 * 1024.0),
            "G": (1000.0 ** 3) / (1024.0 * 1024.0),
        }
        for suf, mult in units.items():
            if s.endswith(suf):
                return int(round(float(s[: -len(suf)]) * mult))
        return int(round(float(s) / (1024.0 * 1024.0)))
    except Exception:
        return 0


def _compute_deploy_stats(deps: list[dict]) -> dict:
    total = len(deps)
    deployed = sum(1 for d in deps if d.get("status") == "Deployed")
    failed = sum(1 for d in deps if d.get("status") == "Failed")
    stopped = sum(1 for d in deps if d.get("status") == "Stopped")
    deploying = sum(1 for d in deps if d.get("status") == "Deploying")
    completed = deployed + failed
    rate = round((deployed / completed) * 100.0, 1) if completed > 0 else (100.0 if deployed > 0 else 0.0)
    last_at = ""
    for d in deps:
        ts = str(d.get("deployed_at") or d.get("last_action_time") or d.get("modified") or "")
        if ts and (not last_at or ts > last_at):
            last_at = ts
    return {
        "totalDeploys": total,
        "deployedDeploys": deployed,
        "failedDeploys": failed,
        "stoppedDeploys": stopped,
        "deployingDeploys": deploying,
        "successRatePct": rate,
        "lastDeployAt": last_at,
    }


def _build_deploy_timeline(deps: list[dict], audit_logs: list[dict]) -> dict:
    """Build real RBAC-scoped bucketed deployment and audit timelines for 24h, 7d, and 30d views."""
    now = now_datetime()

    def _bucket_series(hours_total: int, num_buckets: int, fmt: str):
        step_sec = (hours_total * 3600) / num_buckets
        start_dt = now - timedelta(hours=hours_total)
        buckets = []
        for idx in range(num_buckets):
            b_dt = start_dt + timedelta(seconds=(idx + 1) * step_sec)
            buckets.append({
                "label": b_dt.strftime(fmt),
                "deployed": 0,
                "failed": 0,
                "stopped": 0,
                "actions": 0,
                "total": 0,
            })

        def _slot_for(ts_val):
            if not ts_val:
                return None
            try:
                dt = get_datetime(ts_val)
                delta = (dt - start_dt).total_seconds()
                if delta < 0 or delta > hours_total * 3600:
                    return None
                return min(num_buckets - 1, max(0, int(delta / step_sec)))
            except Exception:
                return None

        for d in deps:
            idx = _slot_for(d.get("deployed_at") or d.get("last_action_time") or d.get("creation"))
            if idx is None:
                continue
            st = str(d.get("status") or "").lower()
            if st == "deployed":
                buckets[idx]["deployed"] += 1
            elif st == "failed":
                buckets[idx]["failed"] += 1
            elif st == "stopped":
                buckets[idx]["stopped"] += 1
            buckets[idx]["total"] += 1

        for log in audit_logs:
            act_name = str(log.get("action") or "").strip().lower()
            if act_name in ("login", "logout"):
                continue
            idx = _slot_for(log.get("timestamp"))
            if idx is None:
                continue
            buckets[idx]["actions"] += 1
        return buckets

    return {
        "24h": _bucket_series(24, 12, "%H:%M"),
        "7d": _bucket_series(24 * 7, 7, "%a"),
        "30d": _bucket_series(24 * 30, 10, "%b %d"),
    }


def _collect_admin_cluster_metrics(svc: TeleportM2MService, latest_deps: list[dict], workspaces: list[dict]):
    """Collect live K3s node metrics, tenant resource leaderboard, crash alerts, and control-plane health."""
    kubectl = svc._kubectl_bin()
    tbot_kc = svc._tbot_kubeconfig()

    nodes = []
    alerts = []
    ns_metrics = {}
    cp_pods = []
    node_pod_counts = {}

    kube_specs = {
        "nodes": (["get", "nodes", "-o", "json"], 8),
        "node_metrics": (["get", "--raw", "/apis/metrics.k8s.io/v1beta1/nodes"], 8),
        "pods": (["get", "pods", "-A", "-o", "json"], 10),
        "pod_metrics": (["get", "--raw", "/apis/metrics.k8s.io/v1beta1/pods"], 8),
        "rq": (["get", "resourcequotas", "-A", "-o", "json"], 8),
        "pvc": (["get", "persistentvolumeclaims", "-A", "-o", "json"], 8),
    }
    kube_res = {k: (1, "", "") for k in kube_specs}
    try:
        with ThreadPoolExecutor(max_workers=len(kube_specs)) as pool:
            futs = {
                k: pool.submit(_run_kubectl, kubectl, tbot_kc, args, to)
                for k, (args, to) in kube_specs.items()
            }
            for k, fut in futs.items():
                try:
                    kube_res[k] = fut.result()
                except Exception as exc:
                    frappe.logger().warning(f"admin kubectl {k} failed: {exc}")
    except Exception as exc:
        frappe.logger().warning(f"admin metrics pool failed: {exc}")

    try:
        rc_n, out_n, _ = kube_res["nodes"]
        rc_nm, out_nm, _ = kube_res["node_metrics"]
        node_usage = {}
        if rc_nm == 0 and out_nm:
            for item in json.loads(out_nm).get("items", []):
                nm = item.get("metadata", {}).get("name")
                u = item.get("usage", {})
                if nm:
                    node_usage[nm] = {
                        "cpuUsedM": _parse_cpu_m(u.get("cpu")),
                        "memUsedMi": _parse_mem_mi(u.get("memory")),
                    }

        if rc_n == 0 and out_n:
            for n in json.loads(out_n).get("items", []):
                meta = n.get("metadata", {})
                n_name = meta.get("name")
                labels = meta.get("labels", {})
                roles = [k.replace("node-role.kubernetes.io/", "") for k in labels if k.startswith("node-role.kubernetes.io/")]
                conds = {c["type"]: c["status"] for c in (n.get("status", {}).get("conditions") or [])}
                addrs = {a["type"]: a["address"] for a in (n.get("status", {}).get("addresses") or [])}
                alloc = n.get("status", {}).get("allocatable", {})
                cap_cpu = _parse_cpu_m(alloc.get("cpu"))
                cap_mem = _parse_mem_mi(alloc.get("memory"))
                usg = node_usage.get(n_name, {})
                used_cpu = usg.get("cpuUsedM", 0)
                used_mem = usg.get("memUsedMi", 0)
                pressures = [
                    p for p in ("MemoryPressure", "DiskPressure", "PIDPressure")
                    if conds.get(p) == "True"
                ]
                nodes.append({
                    "name": n_name,
                    "ready": conds.get("Ready") == "True",
                    "roles": roles or ["worker"],
                    "ip": addrs.get("InternalIP", "-"),
                    "version": n.get("status", {}).get("nodeInfo", {}).get("kubeletVersion", ""),
                    "cpuUsedM": used_cpu,
                    "cpuCapacityM": cap_cpu,
                    "cpuPct": round((used_cpu / cap_cpu) * 100.0, 1) if cap_cpu > 0 else 0.0,
                    "memUsedMi": used_mem,
                    "memCapacityMi": cap_mem,
                    "memPct": round((used_mem / cap_mem) * 100.0, 1) if cap_mem > 0 else 0.0,
                    "pressures": pressures,
                })
    except Exception as exc:
        frappe.logger().warning(f"admin node metrics check failed: {exc}")

    # Collect cluster-wide pod health, metrics, and tenant ResourceQuotas via tbot read-only RBAC
    dep_by_ns = {d.get("cli_namespace"): d for d in latest_deps if d.get("cli_namespace")}
    try:
        rc_p, out_p, _ = kube_res["pods"]
        rc_pm, out_pm, _ = kube_res["pod_metrics"]
        rc_rq, out_rq, _ = kube_res["rq"]
        rc_pvc, out_pvc, _ = kube_res["pvc"]

        pod_usage = {}
        if rc_pm == 0 and out_pm:
            for item in json.loads(out_pm).get("items", []):
                m = item.get("metadata", {})
                ns = m.get("namespace", "")
                if not ns.startswith("saas-"):
                    continue
                cpu_m = sum(_parse_cpu_m(c.get("usage", {}).get("cpu")) for c in (item.get("containers") or []))
                mem_mi = sum(_parse_mem_mi(c.get("usage", {}).get("memory")) for c in (item.get("containers") or []))
                entry = ns_metrics.setdefault(ns, {"cpuUsedM": 0, "memUsedMi": 0, "cpuLimitM": 0, "memLimitMi": 0, "storageGi": 0.0, "runningPods": 0, "restarts": 0})
                entry["cpuUsedM"] += cpu_m
                entry["memUsedMi"] += mem_mi
                pod_usage[(ns, m.get("name", ""))] = (cpu_m, mem_mi)

        if rc_rq == 0 and out_rq:
            for rq in json.loads(out_rq).get("items", []):
                ns = rq.get("metadata", {}).get("namespace", "")
                if not ns.startswith("saas-"):
                    continue
                hard = rq.get("status", {}).get("hard") or rq.get("spec", {}).get("hard") or {}
                entry = ns_metrics.setdefault(ns, {"cpuUsedM": 0, "memUsedMi": 0, "cpuLimitM": 0, "memLimitMi": 0, "storageGi": 0.0, "runningPods": 0, "restarts": 0})
                entry["cpuLimitM"] = max(entry["cpuLimitM"], _parse_cpu_m(hard.get("limits.cpu")))
                entry["memLimitMi"] = max(entry["memLimitMi"], _parse_mem_mi(hard.get("limits.memory")))

        if rc_pvc == 0 and out_pvc:
            for pvc in json.loads(out_pvc).get("items", []):
                ns = pvc.get("metadata", {}).get("namespace", "")
                if not ns.startswith("saas-"):
                    continue
                req_stor = (pvc.get("spec", {}).get("resources", {}).get("requests") or {}).get("storage") or "0"
                mi = _parse_mem_mi(req_stor)
                entry = ns_metrics.setdefault(ns, {"cpuUsedM": 0, "memUsedMi": 0, "cpuLimitM": 0, "memLimitMi": 0, "storageGi": 0.0, "runningPods": 0, "restarts": 0})
                entry["storageGi"] = round(entry["storageGi"] + (mi / 1024.0), 2)

        if rc_p == 0 and out_p:
            for p in json.loads(out_p).get("items", []):
                meta = p.get("metadata", {})
                ns = meta.get("namespace", "")
                pname = meta.get("name", "")
                node_name = p.get("spec", {}).get("nodeName") or ""
                status = p.get("status", {})
                cs = status.get("containerStatuses") or []
                ready_cnt = sum(1 for c in cs if c.get("ready"))
                total_cnt = len(cs) or len(p.get("spec", {}).get("containers") or [])
                restarts = sum(int(c.get("restartCount", 0)) for c in cs)
                phase = status.get("phase") or "Unknown"

                if node_name:
                    npc = node_pod_counts.setdefault(node_name, {"total": 0, "running": 0})
                    npc["total"] += 1
                    if phase == "Running" and ready_cnt == total_cnt:
                        npc["running"] += 1

                if ns in ("idlistack-auth", "idlistack-saas"):
                    cp_pods.append({
                        "namespace": ns,
                        "name": meta.get("labels", {}).get("app") or meta.get("labels", {}).get("app.kubernetes.io/name") or pname,
                        "readyCnt": ready_cnt,
                        "totalCnt": total_cnt,
                        "ready": f"{ready_cnt}/{total_cnt}",
                        "ok": total_cnt > 0 and ready_cnt == total_cnt and phase == "Running",
                        "restarts": restarts,
                    })
                    continue

                if not ns.startswith("saas-"):
                    continue

                entry = ns_metrics.setdefault(ns, {"cpuUsedM": 0, "memUsedMi": 0, "cpuLimitM": 0, "memLimitMi": 0, "storageGi": 0.0, "runningPods": 0, "restarts": 0})
                if phase == "Running" and ready_cnt == total_cnt:
                    entry["runningPods"] += 1
                entry["restarts"] += restarts

                issue_reason = ""
                issue_msg = ""
                for c in cs:
                    wait = (c.get("state") or {}).get("waiting") or {}
                    term = (c.get("lastState") or {}).get("terminated") or {}
                    if wait.get("reason") in ("CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError"):
                        issue_reason = wait["reason"]
                        issue_msg = wait.get("message") or ""
                        break
                    if term.get("reason") in ("OOMKilled", "Error") and ready_cnt < total_cnt:
                        issue_reason = term["reason"]
                        break

                if issue_reason or (restarts >= 3 and ready_cnt < total_cnt):
                    dep_ref = dep_by_ns.get(ns, {})
                    alerts.append({
                        "namespace": ns,
                        "deploymentName": dep_ref.get("name", ""),
                        "appName": dep_ref.get("app_name") or ns,
                        "ownerEmail": dep_ref.get("ownerEmail", ""),
                        "severity": "error" if issue_reason else "warning",
                        "reason": issue_reason or "HighRestarts",
                        "restarts": restarts,
                        "podName": pname,
                        "message": (issue_msg or f"Pod {pname} not ready ({ready_cnt}/{total_cnt}, {restarts} restarts)")[:220],
                    })
    except Exception as exc:
        frappe.logger().warning(f"admin cluster pod metrics check failed: {exc}")

    # Attach scheduled pod counts per worker/control-plane node
    for nd in nodes:
        npc = node_pod_counts.get(nd["name"], {"total": 0, "running": 0})
        nd["podCount"] = npc["total"]
        nd["runningPodCount"] = npc["running"]

    # Enrich workspaces with live CPU / Memory / Storage consumed across their namespaces
    for ws in workspaces:
        cpu_used = 0
        mem_used = 0
        mem_limit = 0
        storage_gi = 0.0
        for ns in ws.get("namespaces", []):
            m = ns_metrics.get(ns)
            if m:
                cpu_used += m["cpuUsedM"]
                mem_used += m["memUsedMi"]
                mem_limit += m["memLimitMi"]
                storage_gi += m["storageGi"]
        ws["cpuUsedM"] = cpu_used
        ws["memUsedMi"] = mem_used
        ws["memLimitMi"] = mem_limit
        ws["storageGi"] = round(storage_gi, 2)

    # Sort critical errors first, deduplicate noisy multi-pod alerts to 1 per namespace max
    dedup_alerts = {}
    for a in alerts:
        key = a["namespace"]
        if key not in dedup_alerts or a["severity"] == "error":
            dedup_alerts[key] = a
    final_alerts = list(dedup_alerts.values())[:15]

    # Control Plane Health Checks
    db_ok = False
    try:
        frappe.db.sql("SELECT 1")
        db_ok = True
    except Exception:
        pass

    signer_ok = False
    signer_url = (os.environ.get("IDLI_TELEPORT_SIGNER_URL") or "").strip().rstrip("/")
    if signer_url:
        try:
            with urllib.request.urlopen(f"{signer_url}/healthz", timeout=2) as r:
                signer_ok = r.status == 200
        except Exception:
            pass

    gateway_ok = False
    try:
        with urllib.request.urlopen("http://idlistack-saas-api.idlistack-saas.svc.cluster.local/healthz", timeout=2) as r:
            gateway_ok = r.status == 200
    except Exception:
        pass

    tbot_ok = bool(tbot_kc and os.path.exists(tbot_kc) and os.path.getsize(tbot_kc) > 100)

    cp_grouped = {}
    for cp in cp_pods:
        raw_n = str(cp["name"]).replace("idlistack-", "").strip().lower()
        if raw_n.startswith("redis"):
            cname = "redis"
        elif "buildkit" in raw_n:
            cname = "buildkit"
        elif "saas" in raw_n:
            cname = "saas-api"
        elif "mariadb" in raw_n:
            cname = "mariadb"
        elif "frappe" in raw_n:
            cname = "frappe"
        elif "teleport" in raw_n:
            cname = "teleport"
        else:
            cname = raw_n[:9]
        grp = cp_grouped.setdefault(cname, {"name": cname, "namespace": cp["namespace"], "readyCnt": 0, "totalCnt": 0, "restarts": 0, "ok": True})
        grp["readyCnt"] += int(cp.get("readyCnt") or 0)
        grp["totalCnt"] += int(cp.get("totalCnt") or 0)
        grp["restarts"] += int(cp.get("restarts") or 0)
        grp["ok"] = grp["ok"] and bool(cp.get("ok"))

    cp_components = []
    for g in cp_grouped.values():
        ratio = round((g["readyCnt"] / g["totalCnt"]) * 100) if g["totalCnt"] > 0 else 0
        score = ratio if g["restarts"] == 0 else max(35, ratio - min(20, g["restarts"] * 5))
        cp_components.append({
            "name": g["name"],
            "namespace": g["namespace"],
            "ready": f"{g['readyCnt']}/{g['totalCnt']}",
            "ok": g["ok"],
            "restarts": g["restarts"],
            "score": score,
        })
    if "mariadb" not in cp_grouped:
        cp_components.append({"name": "mariadb", "namespace": "idlistack-auth", "ready": "1/1" if db_ok else "0/1", "ok": db_ok, "restarts": 0, "score": 100 if db_ok else 0})
    if "saas-api" not in cp_grouped:
        cp_components.append({"name": "saas-api", "namespace": "idlistack-saas", "ready": "1/1" if gateway_ok else "0/1", "ok": gateway_ok, "restarts": 0, "score": 100 if gateway_ok else 0})
    m2m_ok = signer_ok and tbot_ok
    cp_components.append({
        "name": "m2m-auth",
        "namespace": "idlistack-auth",
        "ready": f"{int(signer_ok) + int(tbot_ok)}/2",
        "ok": m2m_ok,
        "restarts": 0,
        "score": 100 if m2m_ok else (50 if (signer_ok or tbot_ok) else 0),
    })

    control_plane = {
        "mariadb": db_ok,
        "teleportSigner": signer_ok,
        "teleportBot": tbot_ok,
        "buildGateway": gateway_ok,
        "corePodsReady": sum(1 for c in cp_pods if c["ok"]),
        "corePodsTotal": len(cp_pods),
        "components": cp_components,
    }

    return nodes, final_alerts, control_plane


def _resolve_portal_user(required=True):
    """Resolve authenticated Frappe Desk session or active CLI-User Session bearer token."""
    user = getattr(frappe.session, "user", None)
    if user and user != "Guest":
        if not frappe.db.get_value("User", user, "enabled"):
            if required:
                frappe.throw(_("User account is disabled"), frappe.AuthenticationError)
            return None
        return user

    token = get_token_from_request()
    if token:
        sessions = frappe.get_all(
            "CLI-User Session",
            filters={"session_token": token, "status": "Active"},
            fields=["name", "user", "expires_at"],
            limit=1,
        )
        if sessions:
            sess = sessions[0]
            if now_datetime() <= sess.expires_at and frappe.db.get_value("User", sess.user, "enabled"):
                frappe.db.set_value("CLI-User Session", sess.name, "last_active", now_datetime())
                frappe.db.commit()
                return sess.user
            if now_datetime() > sess.expires_at:
                frappe.db.set_value("CLI-User Session", sess.name, "status", "Expired")
                frappe.db.commit()

    if required:
        frappe.throw(_("Authentication required"), frappe.AuthenticationError)
    return None


_AVATAR_MIME = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}


def _avatar_dir() -> str:
    path = frappe.get_site_path("private", "files", "idli_avatars")
    os.makedirs(path, exist_ok=True)
    return path


def _safe_avatar_uid(uid: str) -> str:
    return re.sub(r"[^a-z0-9_-]", "", str(uid or "").strip().lower())


def _normalize_user_image(raw_url: str, uid: str) -> str:
    val = (raw_url or "").strip()
    if not val:
        return ""
    if (
        val.startswith("/api/method/idli_cli.api.portal.user_avatar")
        or val.startswith("http://")
        or val.startswith("https://")
    ):
        return val
    safe_uid = _safe_avatar_uid(uid)
    if safe_uid and (val.startswith("/files/") or val.startswith("/private/files/")):
        return f"/api/method/idli_cli.api.portal.user_avatar?uid={safe_uid}"
    return ""


def _get_read_notif_ids(user: str) -> list[str]:
    if not user or user == "Guest":
        return []
    raw = frappe.defaults.get_user_default("idli_read_notif_ids", user=user)
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x)[:160] for x in parsed if x][-200:]
    except Exception:
        pass
    return []


def _save_read_notif_ids(user: str, ids: list[str]) -> list[str]:
    clean = []
    seen = set()
    for item in ids or []:
        s = str(item or "").strip()[:160]
        if s and s not in seen:
            seen.add(s)
            clean.append(s)
    clean = clean[-200:]
    frappe.defaults.set_user_default("idli_read_notif_ids", json.dumps(clean), user=user)
    return clean


def _user_profile(user: str) -> dict:
    doc = frappe.db.get_value(
        "User",
        user,
        [
            "name",
            "email",
            "full_name",
            "user_type",
            "enabled",
            "user_image",
            "phone",
            "mobile_no",
            "location",
            "bio",
        ],
        as_dict=True,
    ) or {"name": user, "email": user, "full_name": user}
    email = (doc.get("email") or user).strip().lower()
    uid = tenant_user_id(email)
    role = _user_role(user)
    return {
        "user": user,
        "email": email,
        "fullName": (doc.get("full_name") or email.split("@")[0]).strip(),
        "userId": uid,
        "role": role,
        "isAdmin": role == "admin",
        "userImage": _normalize_user_image(doc.get("user_image"), uid),
        "phone": (doc.get("mobile_no") or doc.get("phone") or "").strip(),
        "location": (doc.get("location") or "").strip(),
        "bio": (doc.get("bio") or "").strip(),
        "readNotifIds": _get_read_notif_ids(user),
    }


def _find_login_user(username: str) -> str:
    raw = (username or "").strip()
    if not raw:
        return ""
    if frappe.db.exists("User", raw):
        return raw
    low = raw.lower()
    if frappe.db.exists("User", low):
        return low
    matched = frappe.db.get_value("User", {"email": low, "enabled": 1}, "name")
    if matched:
        return matched
    matched_ci = frappe.db.get_value("User", {"email": raw, "enabled": 1}, "name")
    return matched_ci or low


def _max_apps_limit() -> int:
    try:
        return int(get_default_quota().get("maxApps", 5))
    except Exception:
        return 5


def _attach_quota_profile(prof: dict) -> dict:
    q = get_user_quota(prof["user"], prof["email"])
    active_apps = count_user_active_apps(prof["user"], prof["email"], prof["userId"])
    prof["maxApps"] = q["maxApps"]
    prof["activeApps"] = active_apps
    prof["quotaLeft"] = max(0, q["maxApps"] - active_apps)
    prof["isCustomQuota"] = q["isCustomQuota"]
    prof["maxCpuM"] = q["maxCpuM"]
    prof["maxMemMi"] = q["maxMemMi"]
    prof["maxStorageGi"] = q["maxStorageGi"]
    prof["maxReplicas"] = q["maxReplicas"]
    return prof


def _require_admin():
    viewer = _resolve_portal_user(required=True)
    prof = _user_profile(viewer)
    if not prof["isAdmin"]:
        frappe.throw(_("Administrator privileges required"), frappe.PermissionError)
    return viewer, prof


def _resolve_target_user(identifier: str) -> str:
    raw = (identifier or "").strip()
    if not raw:
        frappe.throw(_("Target user is required"), frappe.ValidationError)
    if frappe.db.exists("User", raw):
        return raw
    low = raw.lower()
    if frappe.db.exists("User", low):
        return low
    matched = frappe.db.get_value("User", {"email": low}, "name")
    if matched:
        return matched
    frappe.throw(_("User '{0}' not found").format(raw), frappe.DoesNotExistError)


def _with_ephemeral_kubeconfig(service: TeleportM2MService, owner_email: str, target_namespace: str, fn):
    minted = service.mint_kubeconfig_only(
        user=owner_email,
        target_namespace=target_namespace,
        user_id=tenant_user_id(owner_email),
        ensure_user=True,
    )
    import base64

    kc_yaml = base64.b64decode(minted["kubeconfig"]).decode("utf-8")
    kubectl = service._kubectl_bin()
    fd, tmp_kc = tempfile.mkstemp(prefix="idli-portal-", suffix=".yaml")
    os.close(fd)
    try:
        with open(tmp_kc, "w", encoding="utf-8") as f:
            f.write(kc_yaml)
        return fn(kubectl, tmp_kc)
    finally:
        if os.path.exists(tmp_kc):
            sz = os.path.getsize(tmp_kc)
            with open(tmp_kc, "wb") as f:
                f.write(b"\x00" * sz)
            os.remove(tmp_kc)


def _run_kubectl(kubectl: str, kubeconfig_path: str, args: list[str], timeout: int = 15):
    proc = subprocess.run(
        [kubectl, "--kubeconfig", kubeconfig_path] + args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=timeout,
    )
    return proc.returncode, proc.stdout, proc.stderr


def _parse_pods_summary(pods_json_str: str) -> list[dict]:
    if not pods_json_str:
        return []
    try:
        items = json.loads(pods_json_str).get("items", [])
    except Exception:
        return []
    pods = []
    for p in items:
        meta = p.get("metadata", {})
        spec = p.get("spec", {})
        status = p.get("status", {})
        cs = status.get("containerStatuses") or []
        ready_cnt = sum(1 for c in cs if c.get("ready"))
        total_cnt = len(cs) or len(spec.get("containers") or [])
        restarts = sum(int(c.get("restartCount", 0)) for c in cs)
        state_msg = status.get("phase", "Unknown")
        for c in cs:
            waiting = (c.get("state") or {}).get("waiting")
            if waiting and waiting.get("reason"):
                state_msg = waiting["reason"]
                break
        pods.append({
            "name": meta.get("name", ""),
            "node": spec.get("nodeName") or "pending",
            "ip": status.get("podIP") or "-",
            "phase": status.get("phase") or "Unknown",
            "state": state_msg,
            "ready": f"{ready_cnt}/{total_cnt}",
            "isReady": total_cnt > 0 and ready_cnt == total_cnt and status.get("phase") == "Running",
            "restarts": restarts,
            "createdAt": meta.get("creationTimestamp", ""),
        })
    return pods


def _deployment_owner(dep_doc) -> str:
    ns_owner = None
    if dep_doc.cli_namespace and frappe.db.exists("CLI-Namespace", dep_doc.cli_namespace):
        ns_owner = frappe.db.get_value("CLI-Namespace", dep_doc.cli_namespace, "owner_user")
    return (dep_doc.user or ns_owner or dep_doc.owner or "").strip()


def _check_deployment_access(dep_doc, viewer: str):
    if _user_role(viewer) == "admin":
        return
    viewer_email = (_user_profile(viewer)["email"]).lower()
    owner_email = (_deployment_owner(dep_doc)).lower()
    if owner_email not in (viewer.lower(), viewer_email):
        frappe.throw(_("Access denied to deployment in another workspace"), frappe.PermissionError)


def _owner_k8s_email(owner_identifier: str) -> str:
    if not owner_identifier:
        return ""
    if frappe.db.exists("User", owner_identifier):
        return (frappe.db.get_value("User", owner_identifier, "email") or owner_identifier).strip().lower()
    return owner_identifier.strip().lower()


def _audit(viewer: str, action: str, target_namespace: str, status: str, details: str):
    valid_actions = {"login", "logout", "deploy", "down", "env-update", "get-kubeconfig", "status", "scale", "stop", "start", "restart"}
    act = action if action in valid_actions else "status"
    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "owner": viewer,
        "user": viewer,
        "action": act,
        "target_namespace": target_namespace or "",
        "status": status,
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1") or "127.0.0.1",
        "timestamp": now_datetime(),
        "details": details[:1000],
    }).insert(ignore_permissions=True)


def _csrf_token() -> str:
    try:
        from frappe.sessions import get_csrf_token
        return get_csrf_token() or ""
    except Exception:
        return ""


def _ensure_portal_token(user: str) -> str:
    """Return the active bearer token for this authenticated portal session, minting one if needed."""
    tok = get_token_from_request()
    if tok and frappe.db.exists("CLI-User Session", {"session_token": tok, "status": "Active"}):
        return tok
    existing = frappe.get_all(
        "CLI-User Session",
        filters={
            "user": user,
            "device_id": "IdliStack-ReactPortal",
            "status": "Active",
            "expires_at": (">", now_datetime()),
        },
        fields=["session_token"],
        order_by="creation desc",
        limit=1,
    )
    if existing and existing[0].get("session_token"):
        return existing[0]["session_token"]
    token, _ = _issue_session(user, "IdliStack-ReactPortal", "2.1.2")
    frappe.db.commit()
    return token


@frappe.whitelist(allow_guest=True)
def portal_session():
    """Return active portal session metadata without throwing on anonymous visitors."""
    user = _resolve_portal_user(required=False)
    if not user:
        return {"authenticated": False, "csrfToken": _csrf_token()}
    prof = _attach_quota_profile(_user_profile(user))
    prof["authenticated"] = True
    prof["csrfToken"] = _csrf_token()
    prof["token"] = _ensure_portal_token(user)
    return prof


@frappe.whitelist(allow_guest=True)
def portal_login(username=None, password=None):
    """Authenticate Frappe User (email or Administrator) and establish browser + CLI session."""
    if not username or not password:
        frappe.throw(_("Username/email and password are required"), frappe.AuthenticationError)

    from frappe.utils.password import check_password

    target_user = _find_login_user(username)
    try:
        user = check_password(target_user, password)
    except Exception:
        frappe.throw(_("Invalid credentials"), frappe.AuthenticationError)

    if not frappe.db.get_value("User", user, "enabled"):
        frappe.throw(_("Account is disabled in Frappe"), frappe.AuthenticationError)

    prof = _attach_quota_profile(_user_profile(user))
    try:
        TeleportM2MService().ensure_teleport_user(prof["email"], prof["userId"])
    except Exception as exc:
        frappe.logger().warning(f"Teleport user sync skipped for {prof['email']}: {exc}")

    token, expires_at = _issue_session(user, "IdliStack-ReactPortal", "2.1.2")
    try:
        frappe.local.login_manager.login_as(user)
    except Exception:
        pass

    _audit(user, "login", "", "Success", f"Signed into React Portal ({prof['role']})")
    frappe.db.commit()

    return {
        "authenticated": True,
        "token": token,
        "expires_at": expires_at,
        "csrfToken": _csrf_token(),
        **prof,
    }


@frappe.whitelist(allow_guest=True)
def portal_register(email=None, password=None, full_name=None):
    """Self-service Frappe + Teleport M2M registration for isolated user workspace."""
    res = cli_register_api(
        email=email,
        password=password,
        full_name=full_name or "",
        device_id="IdliStack-ReactPortal",
        client_version="2.1.2",
    )
    user = res["user"]
    try:
        frappe.local.login_manager.login_as(user)
        frappe.db.commit()
    except Exception:
        pass
    prof = _attach_quota_profile(_user_profile(user))
    return {
        "authenticated": True,
        "token": res["token"],
        "expires_at": res["expires_at"],
        "csrfToken": _csrf_token(),
        **prof,
    }


@frappe.whitelist(allow_guest=True)
def portal_logout(token=None):
    """Log out active Frappe cookie session and revoke bearer CLI session if present."""
    res = cli_logout(token=token)
    try:
        if getattr(frappe.session, "user", None) and frappe.session.user != "Guest":
            frappe.local.login_manager.logout()
            frappe.db.commit()
    except Exception:
        pass
    if isinstance(res, dict):
        res["csrfToken"] = _csrf_token()
    return res


def _build_workspaces_list(viewer_prof: dict, all_namespaces: list[dict], latest_deps: list[dict], all_deps: list[dict], defaults: dict, overrides: dict) -> tuple[list[dict], list[dict]]:
    user_meta = {}
    all_users_map = {}
    users = frappe.get_all(
        "User",
        filters={"name": ["not in", ["Guest"]]},
        fields=[
            "name",
            "email",
            "full_name",
            "user_type",
            "enabled",
            "creation",
            "user_image",
            "phone",
            "mobile_no",
            "location",
            "bio",
        ],
    )
    active_sess_rows = frappe.get_all(
        "CLI-User Session",
        filters={"status": "Active", "expires_at": (">", now_datetime())},
        fields=["user"],
    )
    sess_counts = {}
    for sr in active_sess_rows:
        uk = (sr.get("user") or "").strip().lower()
        if uk:
            sess_counts[uk] = sess_counts.get(uk, 0) + 1

    for u in users:
        em = (u.get("email") or u["name"]).strip().lower()
        key = u["name"].lower()
        uid = tenant_user_id(em)
        q = get_user_quota(u["name"], em, defaults=defaults, overrides=overrides)
        info = {
            "user": u["name"],
            "email": em,
            "fullName": (u.get("full_name") or em.split("@")[0]).strip(),
            "userId": uid,
            "role": _user_role(u["name"]),
            "enabled": bool(u.get("enabled")),
            "creation": str(u.get("creation") or ""),
            "userImage": _normalize_user_image(u.get("user_image"), uid),
            "phone": (u.get("mobile_no") or u.get("phone") or "").strip(),
            "location": (u.get("location") or "").strip(),
            "bio": (u.get("bio") or "").strip(),
            "activeSessions": sess_counts.get(key, 0) + (sess_counts.get(em, 0) if em != key else 0),
            "namespaces": [],
            "activeApps": 0,
            "deployedApps": 0,
            "runningReplicas": 0,
            "totalDeploys": 0,
            "deployedDeploys": 0,
            "failedDeploys": 0,
            "maxApps": q["maxApps"],
            "isCustomQuota": q["isCustomQuota"],
            "customMaxApps": q["customMaxApps"],
            "maxCpuM": q["maxCpuM"],
            "maxMemMi": q["maxMemMi"],
            "maxStorageGi": q["maxStorageGi"],
            "maxReplicas": q["maxReplicas"],
            "quotaNotes": q["notes"],
            "quotaUpdatedAt": q["updatedAt"],
            "cpuUsedM": 0,
            "memUsedMi": 0,
            "memLimitMi": 0,
            "storageGi": 0.0,
        }
        all_users_map[key] = info
        if info["enabled"]:
            user_meta[key] = info
            user_meta[em] = info

    seen_ids = set()
    workspaces = []

    def get_ws(owner_key: str):
        k = (owner_key or "").strip().lower()
        if not k:
            return None
        ws = user_meta.get(k) or all_users_map.get(k)
        if not ws:
            q = get_user_quota(k, k, defaults=defaults, overrides=overrides)
            ws = {
                "user": owner_key,
                "email": k,
                "fullName": k.split("@")[0],
                "userId": tenant_user_id(k),
                "role": "user",
                "enabled": True,
                "creation": "",
                "userImage": "",
                "phone": "",
                "location": "",
                "bio": "",
                "activeSessions": 0,
                "namespaces": [],
                "activeApps": 0,
                "deployedApps": 0,
                "runningReplicas": 0,
                "totalDeploys": 0,
                "deployedDeploys": 0,
                "failedDeploys": 0,
                "maxApps": q["maxApps"],
                "isCustomQuota": q["isCustomQuota"],
                "customMaxApps": q["customMaxApps"],
                "maxCpuM": q["maxCpuM"],
                "maxMemMi": q["maxMemMi"],
                "maxStorageGi": q["maxStorageGi"],
                "maxReplicas": q["maxReplicas"],
                "quotaNotes": q["notes"],
                "quotaUpdatedAt": q["updatedAt"],
                "cpuUsedM": 0,
                "memUsedMi": 0,
                "memLimitMi": 0,
                "storageGi": 0.0,
            }
            user_meta[k] = ws
        return ws

    for ns in all_namespaces:
        ws = get_ws(ns.get("owner_user"))
        if ws and ns["namespace_name"] not in ws["namespaces"]:
            ws["namespaces"].append(ns["namespace_name"])
            if ns.get("status") == "Active" and ns["namespace_name"].startswith(f"saas-{ws['userId']}-"):
                ws["activeApps"] += 1

    for d in latest_deps:
        ws = get_ws(d.get("ownerEmail") or d.get("user"))
        if ws:
            if d.get("status") == "Deployed":
                ws["deployedApps"] += 1
            ws["runningReplicas"] += int(d.get("running_replicas") or 0)

    for d in all_deps:
        ws = get_ws(d.get("ownerEmail") or d.get("user"))
        if ws:
            ws["totalDeploys"] += 1
            if d.get("status") == "Deployed":
                ws["deployedDeploys"] += 1
            elif d.get("status") == "Failed":
                ws["failedDeploys"] += 1

    def finalize_ws(ws: dict):
        ws_max = int(ws["maxApps"]) if ws.get("maxApps") is not None else int(defaults["maxApps"])
        ws["maxApps"] = ws_max
        ws["quotaLeft"] = max(0, ws_max - int(ws.get("activeApps") or 0))
        completed = ws["deployedDeploys"] + ws["failedDeploys"]
        ws["successRatePct"] = round((ws["deployedDeploys"] / completed) * 100.0, 1) if completed > 0 else (100.0 if ws["deployedDeploys"] > 0 else 0.0)
        if not viewer_prof["isAdmin"]:
            ws.pop("runningReplicas", None)
        return ws

    all_users_list = []
    if viewer_prof["isAdmin"]:
        for uinfo in all_users_map.values():
            all_users_list.append(finalize_ws(dict(uinfo)))
        all_users_list.sort(key=lambda w: (0 if w["role"] == "admin" else 1, 0 if w["enabled"] else 1, -w["activeApps"], w["email"]))

        for ws in user_meta.values():
            uid = ws["user"].lower()
            if uid in seen_ids:
                continue
            seen_ids.add(uid)
            if ws["namespaces"] or ws["deployedApps"] or uid == viewer_prof["user"].lower():
                workspaces.append(finalize_ws(ws))
        workspaces.sort(key=lambda w: (-w["deployedApps"], -len(w["namespaces"]), w["email"]))
    else:
        own = get_ws(viewer_prof["user"]) or get_ws(viewer_prof["email"])
        if own:
            workspaces.append(finalize_ws(own))

    return workspaces, all_users_list


@frappe.whitelist(allow_guest=True)
def portal_bootstrap(workspace=None, include_history=0):
    """
    Single bootstrap endpoint for the React UI.
    - Admin ('System Manager') has cluster-wide visibility across all workspaces & users.
    - Standard users strictly see ONLY their own isolated workspace, deployments, sessions & audits.
    """
    viewer = _resolve_portal_user(required=True)
    prof = _attach_quota_profile(_user_profile(viewer))
    is_admin = prof["isAdmin"]
    defaults, overrides = get_all_quota_rows()
    history_flag = str(include_history).strip().lower() in ("1", "true", "yes")

    # Fetch all records (role enforcement happens strictly below)
    all_namespaces = frappe.get_all(
        "CLI-Namespace",
        fields=["name", "namespace_name", "owner_user", "cluster", "status", "teleport_role", "modified"],
        order_by="modified desc",
        limit=200,
    )
    all_deps_raw = frappe.get_all(
        "CLI-Deployment",
        fields=[
            "name", "app_name", "cli_namespace", "user", "helm_release_name",
            "image_tag", "status", "access_url", "replicas", "running_replicas",
            "deployed_at", "last_action", "last_action_time", "live_status_detail",
            "creation", "modified",
        ],
        order_by="modified desc",
        limit=200,
    )

    user_lookup = {}
    for u in frappe.get_all("User", fields=["name", "email", "full_name"]):
        em = (u.get("email") or u["name"]).strip().lower()
        info = {"email": em, "fullName": (u.get("full_name") or em.split("@")[0]).strip(), "userId": tenant_user_id(em)}
        user_lookup[u["name"].lower()] = info
        user_lookup[em] = info

    ns_owner_map = {n["namespace_name"]: n.get("owner_user") for n in all_namespaces}

    # Filter baseline set by RBAC
    visible_namespaces = []
    for n in all_namespaces:
        owner_key = (n.get("owner_user") or "").strip().lower()
        if is_admin or owner_key in (viewer.lower(), prof["email"]) or n["namespace_name"].startswith(f"saas-{prof['userId']}-"):
            visible_namespaces.append(n)

    visible_deps_all = []
    for d in all_deps_raw:
        owner_raw = (d.get("user") or ns_owner_map.get(d.get("cli_namespace")) or "").strip()
        meta = user_lookup.get(owner_raw.lower(), {
            "email": owner_raw.lower(),
            "fullName": owner_raw.split("@")[0] if owner_raw else "unknown",
            "userId": tenant_user_id(owner_raw),
        })
        if not is_admin:
            if meta["email"] != prof["email"] and owner_raw.lower() != viewer.lower() and not (d.get("cli_namespace") or "").startswith(f"saas-{prof['userId']}-"):
                continue
        row = dict(d)
        row["ownerEmail"] = meta["email"]
        row["ownerName"] = meta["fullName"]
        row["ownerUid"] = meta["userId"]
        row["isM2M"] = bool((d.get("cli_namespace") or "").startswith("saas-"))
        visible_deps_all.append(row)

    # Latest M2M records per (cli_namespace, app_name) for clean default view, or full history
    latest_map = {}
    for d in visible_deps_all:
        key = (d.get("cli_namespace") or "", d.get("app_name") or d["name"])
        if key not in latest_map:
            latest_map[key] = d
    latest_deps = [d for d in latest_map.values() if d["isM2M"]]

    workspaces, all_users = _build_workspaces_list(prof, visible_namespaces, latest_deps, visible_deps_all, defaults, overrides)

    # Resolve active workspace filter
    req_ws = (workspace or "").strip().lower()
    if is_admin:
        active_ws = req_ws if req_ws and req_ws != "all" else "all"
    else:
        active_ws = prof["email"]

    deps_source = visible_deps_all if history_flag else latest_deps
    ns_source = visible_namespaces if history_flag else [n for n in visible_namespaces if (n.get("namespace_name") or "").startswith("saas-")]
    if active_ws != "all":
        target_uid = tenant_user_id(active_ws)
        scoped_deps = [
            d for d in deps_source
            if d["ownerEmail"] == active_ws or (d.get("cli_namespace") or "").startswith(f"saas-{target_uid}-")
        ]
        scoped_all_deps = [
            d for d in visible_deps_all
            if d["ownerEmail"] == active_ws or (d.get("cli_namespace") or "").startswith(f"saas-{target_uid}-")
        ]
        scoped_ns = [
            n for n in ns_source
            if (n.get("owner_user") or "").lower() == active_ws or n["namespace_name"].startswith(f"saas-{target_uid}-")
        ]
    else:
        scoped_deps = deps_source
        scoped_all_deps = visible_deps_all
        scoped_ns = ns_source

    deploy_counts = {}
    for d in scoped_all_deps:
        k = (d.get("cli_namespace") or "", d.get("app_name") or d["name"])
        deploy_counts[k] = deploy_counts.get(k, 0) + 1
    for d in scoped_deps:
        k = (d.get("cli_namespace") or "", d.get("app_name") or d["name"])
        d["deployCount"] = deploy_counts.get(k, 1)
        if not is_admin:
            d.pop("replicas", None)
            d.pop("running_replicas", None)

    deploy_stats = _compute_deploy_stats(scoped_all_deps)

    # Audit Logs (masked/scoped strictly by role & active workspace)
    audit_filters = {}
    if not is_admin:
        audit_filters["user"] = viewer
    elif active_ws != "all":
        audit_filters["user"] = active_ws

    audit_logs = frappe.get_all(
        "CLI-Audit Log",
        filters=audit_filters,
        fields=["name", "user", "action", "target_namespace", "status", "ip_address", "timestamp", "details"],
        order_by="timestamp desc",
        limit=60,
    )
    deploy_timeline = _build_deploy_timeline(scoped_all_deps, audit_logs)

    # CLI Sessions (NEVER return raw session_token!)
    sess_filters = {}
    if not is_admin:
        sess_filters["user"] = viewer
    elif active_ws != "all":
        sess_filters["user"] = active_ws

    raw_sessions = frappe.get_all(
        "CLI-User Session",
        filters=sess_filters,
        fields=["name", "user", "session_token", "device_id", "ip_address", "client_version", "status", "expires_at", "last_active", "creation"],
        order_by="last_active desc",
        limit=40,
    )
    sessions = []
    for s in raw_sessions:
        tok = s.pop("session_token", "") or ""
        s["tokenPreview"] = f"{tok[:6]}...{tok[-4:]}" if len(tok) > 12 else "***"
        sessions.append(s)

    # Live Cluster Metrics & Alerts strictly for Cluster Admins
    nodes = []
    alerts = []
    control_plane = None
    if is_admin:
        try:
            svc = TeleportM2MService()
            nodes, alerts, control_plane = _collect_admin_cluster_metrics(svc, latest_deps, workspaces)
            alert_ns = {a["namespace"] for a in alerts}
            for d in latest_deps:
                ns = d.get("cli_namespace") or ""
                if d.get("status") == "Failed" and ns and ns not in alert_ns:
                    alerts.append({
                        "namespace": ns,
                        "deploymentName": d.get("name", ""),
                        "appName": d.get("app_name") or ns,
                        "ownerEmail": d.get("ownerEmail", ""),
                        "severity": "error",
                        "reason": "DeployFailed",
                        "restarts": 0,
                        "podName": "",
                        "message": d.get("last_action") or "Latest rollout failed",
                    })
        except Exception as exc:
            frappe.logger().warning(f"portal_bootstrap admin metrics skipped: {exc}")

        ws_metrics_by_user = {w["user"].lower(): w for w in workspaces}
        for urow in all_users:
            wm = ws_metrics_by_user.get(urow["user"].lower())
            if wm:
                urow["cpuUsedM"] = wm.get("cpuUsedM", 0)
                urow["memUsedMi"] = wm.get("memUsedMi", 0)
                urow["memLimitMi"] = wm.get("memLimitMi", 0)
                urow["storageGi"] = wm.get("storageGi", 0.0)

    return {
        "viewer": prof,
        "activeWorkspace": active_ws,
        "workspaces": workspaces,
        "users": all_users if is_admin else [],
        "quotaDefaults": defaults if is_admin else None,
        "deployments": scoped_deps,
        "namespaces": scoped_ns,
        "auditLogs": audit_logs,
        "sessions": sessions,
        "nodes": nodes,
        "alerts": alerts,
        "controlPlane": control_plane,
        "deployStats": deploy_stats,
        "deployTimeline": deploy_timeline,
    }


@frappe.whitelist(allow_guest=True)
def deployment_live_detail(name=None, log_lines=100):
    """Fetch live K3s health, CPU/RAM metrics, events, and container logs via Teleport M2M."""
    viewer = _resolve_portal_user(required=True)
    is_admin = _user_role(viewer) == "admin"
    if not name or not frappe.db.exists("CLI-Deployment", name):
        frappe.throw(_("Deployment not found"), frappe.DoesNotExistError)

    dep = frappe.get_doc("CLI-Deployment", name)
    _check_deployment_access(dep, viewer)

    def _safe_dep_dict():
        d = dep.as_dict()
        if not is_admin:
            d.pop("replicas", None)
            d.pop("running_replicas", None)
        return d

    ns = dep.cli_namespace or ""
    app = dep.app_name or dep.helm_release_name or ""
    owner_email = _owner_k8s_email(_deployment_owner(dep))
    tail = max(20, min(int(log_lines or 100), 400))

    audit_events = frappe.get_all(
        "CLI-Audit Log",
        filters={"target_namespace": ns} if ns else {"user": owner_email},
        fields=["name", "user", "action", "status", "ip_address", "timestamp", "details"],
        order_by="timestamp desc",
        limit=20,
    )

    if not ns.startswith("saas-") or not owner_email:
        return {
            "deployment": _safe_dep_dict(),
            "liveAvailable": False,
            "reason": "Legacy non-M2M namespace (live inspection via Teleport M2M applies to saas-* workloads).",
            "pods": [],
            "hosts": [],
            "events": [],
            "resources": None,
            "healthSummary": {"state": dep.status or "Unknown", "headline": "Historical deployment record", "hint": ""},
            "logs": dep.rollout_log or "",
            "auditEvents": audit_events,
        }

    svc = TeleportM2MService()
    try:
        try:
            tbot_kc = svc._tbot_kubeconfig()
            rc_ns, _, _ = _run_kubectl(svc._kubectl_bin(), tbot_kc, ["get", "namespace", ns], timeout=10)
            if rc_ns != 0:
                msg = f"Namespace '{ns}' does not currently exist in K3s (workload already torn down or not yet provisioned)."
                return {
                    "deployment": _safe_dep_dict(),
                    "liveAvailable": False,
                    "reason": msg,
                    "pods": [],
                    "hosts": [],
                    "events": [],
                    "resources": None,
                    "healthSummary": {"state": "Stopped", "headline": "Workspace not running in cluster", "hint": msg},
                    "logs": dep.rollout_log or "",
                    "auditEvents": audit_events,
                }
        except Exception:
            pass

        def _inspect(kubectl, kc):
            dep_name_alt = dep.helm_release_name if dep.helm_release_name and dep.helm_release_name != app else ""
            inspect_specs = {
                "dep": (["get", "deployment", app, "-n", ns, "-o", "json"], 8),
                "pods": (["get", "pods", "-n", ns, "-o", "json"], 8),
                "ing": (["get", "ingress", "-n", ns, "-o", "json"], 8),
                "pod_metrics": (["get", "--raw", f"/apis/metrics.k8s.io/v1beta1/namespaces/{ns}/pods"], 8),
                "rq": (["get", "resourcequotas", "-n", ns, "-o", "json"], 8),
                "pvc": (["get", "pvc", "-n", ns, "-o", "json"], 8),
                "events": (["get", "events", "-n", ns, "--sort-by=.lastTimestamp", "-o", "json"], 8),
            }
            if dep_name_alt:
                inspect_specs["dep_alt"] = (["get", "deployment", dep_name_alt, "-n", ns, "-o", "json"], 8)

            res_map = {k: (1, "", "") for k in inspect_specs}
            with ThreadPoolExecutor(max_workers=len(inspect_specs)) as pool:
                futs = {k: pool.submit(_run_kubectl, kubectl, kc, args, to) for k, (args, to) in inspect_specs.items()}
                for k, fut in futs.items():
                    try:
                        res_map[k] = fut.result()
                    except Exception:
                        pass

            rc_d, out_d, err_d = res_map["dep"]
            if rc_d != 0 and "dep_alt" in res_map:
                rc_d, out_d, err_d = res_map["dep_alt"]

            desired, ready = int(dep.replicas or 0), int(dep.running_replicas or 0)
            dep_exists = False
            if rc_d == 0 and out_d:
                dep_exists = True
                dj = json.loads(out_d)
                desired = int(dj.get("spec", {}).get("replicas", 0))
                ready = int(dj.get("status", {}).get("readyReplicas", 0))

            _, out_p, _ = res_map["pods"]
            pods = _parse_pods_summary(out_p)

            _, out_ing, _ = res_map["ing"]
            hosts = []
            try:
                for ing in json.loads(out_ing or "{}").get("items", []):
                    for r in ing.get("spec", {}).get("rules", []):
                        if r.get("host"):
                            hosts.append(r["host"])
            except Exception:
                pass

            # Resource usage & quotas inside isolated namespace
            cpu_used_m = 0
            mem_used_mi = 0
            rc_pm, out_pm, _ = res_map["pod_metrics"]
            if rc_pm == 0 and out_pm:
                try:
                    for item in json.loads(out_pm).get("items", []):
                        for c in (item.get("containers") or []):
                            u = c.get("usage", {})
                            cpu_used_m += _parse_cpu_m(u.get("cpu"))
                            mem_used_mi += _parse_mem_mi(u.get("memory"))
                except Exception:
                    pass

            cpu_limit_m = 0
            mem_limit_mi = 0
            storage_req = ""
            _, out_rq, _ = res_map["rq"]
            if out_rq:
                try:
                    for rq in json.loads(out_rq).get("items", []):
                        hard = rq.get("status", {}).get("hard") or rq.get("spec", {}).get("hard") or {}
                        cpu_limit_m = max(cpu_limit_m, _parse_cpu_m(hard.get("limits.cpu")))
                        mem_limit_mi = max(mem_limit_mi, _parse_mem_mi(hard.get("limits.memory")))
                except Exception:
                    pass

            _, out_pvc, _ = res_map["pvc"]
            if out_pvc:
                try:
                    pvcs = json.loads(out_pvc).get("items", [])
                    if pvcs:
                        tot_mi = sum(
                            _parse_mem_mi((p.get("spec", {}).get("resources", {}).get("requests") or {}).get("storage") or "0")
                            for p in pvcs
                        )
                        if tot_mi >= 1024:
                            storage_req = f"{round(tot_mi / 1024.0, 1)} GiB"
                        elif tot_mi > 0:
                            storage_req = f"{tot_mi} MiB"
                except Exception:
                    pass

            events = []
            _, out_ev, _ = res_map["events"]
            if out_ev:
                try:
                    for ev in reversed(json.loads(out_ev).get("items", [])[-20:]):
                        etype = ev.get("type") or "Normal"
                        reason = ev.get("reason") or ""
                        msg = (ev.get("message") or "").strip()
                        # Hide transient HPA initial metrics-scrape noise from standard users
                        if not is_admin and reason in ("FailedComputeMetricsReplicas", "FailedGetResourceMetric", "ScalingReplicaSet"):
                            continue
                        if msg and (etype != "Normal" or reason in ("Started", "Pulled", "ScalingReplicaSet")):
                            events.append({
                                "type": etype,
                                "reason": reason,
                                "message": msg[:260],
                                "count": int(ev.get("count") or 1),
                                "time": ev.get("lastTimestamp") or ev.get("eventTime") or "",
                            })
                        if len(events) >= 8:
                            break
                except Exception:
                    pass

            # Only fetch pod logs when pods exist (avoids 15-20s kubectl watch hang on 0-replica apps)
            logs_txt = ""
            if pods:
                target_pod = next((p["name"] for p in pods if p.get("isReady")), pods[0]["name"])
                try:
                    rc_l, out_l, err_l = _run_kubectl(
                        kubectl,
                        kc,
                        ["logs", target_pod, "-n", ns, f"--tail={tail}", "--all-containers=true", "--pod-running-timeout=3s"],
                        timeout=7,
                    )
                    if rc_l == 0 and out_l.strip():
                        logs_txt = out_l
                    else:
                        rc_prev, out_prev, _ = _run_kubectl(
                            kubectl,
                            kc,
                            ["logs", target_pod, "-n", ns, f"--tail={tail}", "--all-containers=true", "--previous"],
                            timeout=5,
                        )
                        logs_txt = out_prev.strip() if rc_prev == 0 and out_prev.strip() else (out_l or err_l or "")
                except Exception:
                    logs_txt = ""
            if not logs_txt:
                if desired == 0:
                    logs_txt = dep.rollout_log or "Application is currently scaled to 0 replicas (Stopped). Click Manage App -> Start App to resume traffic."
                else:
                    logs_txt = dep.rollout_log or "No container logs available yet."

            # Summarize friendly health diagnosis
            crashing_pod = next((p for p in pods if p.get("state") in ("CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError", "Error", "OOMKilled")), None)
            warn_ev = next((e for e in events if e["type"] != "Normal"), None)
            total_restarts = sum(int(p.get("restarts") or 0) for p in pods)

            if desired == 0:
                health = {"state": "Stopped", "headline": "Application is stopped", "hint": "Use Start App in Lifecycle Controls to resume traffic."}
            elif crashing_pod:
                reason = crashing_pod["state"]
                hint = warn_ev["message"] if warn_ev else "Check the application logs for startup errors or missing environment variables."
                health = {"state": "Crashing", "headline": f"Startup issue ({reason})", "hint": hint}
            elif ready > 0:
                health = {"state": "Healthy", "headline": "Application is live and passing readiness checks", "hint": ""}
            else:
                health = {
                    "state": "Starting",
                    "headline": "Application is initializing",
                    "hint": warn_ev["message"] if warn_ev else "Waiting for container startup and health checks.",
                }

            resources = {
                "cpuUsedM": cpu_used_m,
                "cpuLimitM": cpu_limit_m,
                "cpuPct": round((cpu_used_m / cpu_limit_m) * 100.0, 1) if cpu_limit_m > 0 else 0.0,
                "memUsedMi": mem_used_mi,
                "memLimitMi": mem_limit_mi,
                "memPct": round((mem_used_mi / mem_limit_mi) * 100.0, 1) if mem_limit_mi > 0 else 0.0,
                "storageRequested": storage_req,
            }

            return {
                "depExists": dep_exists,
                "desired": desired,
                "ready": ready,
                "pods": pods,
                "hosts": hosts,
                "logs": logs_txt,
                "resources": resources,
                "events": events,
                "healthSummary": health,
                "restarts": total_restarts,
                "err": err_d if not dep_exists else "",
            }

        live = _with_ephemeral_kubeconfig(svc, owner_email, ns, _inspect)

        if live["depExists"]:
            hs = live.get("healthSummary", {}).get("state", "")
            new_status = (
                "Stopped" if live["desired"] == 0
                else ("Failed" if hs == "Crashing"
                      else ("Deployed" if live["ready"] > 0 else "Deploying"))
            )
            frappe.db.set_value("CLI-Deployment", dep.name, {
                "replicas": live["desired"],
                "running_replicas": live["ready"],
                "status": new_status,
            })
            frappe.db.commit()
            dep.reload()

        return {
            "deployment": _safe_dep_dict(),
            "liveAvailable": live["depExists"],
            "reason": "" if live["depExists"] else (live["err"] or "Deployment not currently active in cluster"),
            "pods": live["pods"] if is_admin else [],
            "hosts": live.get("hosts", []),
            "resources": live.get("resources"),
            "events": live.get("events", []),
            "healthSummary": live.get("healthSummary"),
            "logs": live["logs"],
            "auditEvents": audit_events,
        }
    except Exception as exc:
        return {
            "deployment": _safe_dep_dict(),
            "liveAvailable": False,
            "reason": str(exc),
            "pods": [],
            "hosts": [],
            "resources": None,
            "events": [],
            "healthSummary": {"state": "Unavailable", "headline": "Unable to query live status", "hint": str(exc)},
            "logs": dep.rollout_log or "",
            "auditEvents": audit_events,
        }


@frappe.whitelist(allow_guest=True)
def deployment_action(name=None, action=None, replicas=None):
    """Execute lifecycle operations (scale/stop/start/restart/delete) strictly via Teleport M2M."""
    viewer = _resolve_portal_user(required=True)
    act = (action or "").strip().lower()
    if act not in VALID_ACTIONS:
        frappe.throw(_("Invalid action: {0}").format(act), frappe.ValidationError)
    if not name or not frappe.db.exists("CLI-Deployment", name):
        frappe.throw(_("Deployment not found"), frappe.DoesNotExistError)

    dep = frappe.get_doc("CLI-Deployment", name)
    _check_deployment_access(dep, viewer)
    is_admin = _user_role(viewer) == "admin"
    if act == "scale" and not is_admin:
        frappe.throw(_("Only administrators can scale replica counts"), frappe.PermissionError)

    ns = dep.cli_namespace or ""
    app = dep.app_name or dep.helm_release_name or ""
    owner_email = _owner_k8s_email(_deployment_owner(dep))
    if not ns.startswith("saas-") or not owner_email:
        frappe.throw(_("Lifecycle operations are supported only on Teleport M2M saas-* namespaces"), frappe.ValidationError)

    svc = TeleportM2MService()
    if act == "delete":
        svc.delete_tenant_namespace(ns)
        sync_saas_gateway_prune(user_id=tenant_user_id(owner_email), email=owner_email, slug=app, namespace=ns)
        for row in frappe.get_all("CLI-Deployment", filters={"cli_namespace": ns}, pluck="name"):
            frappe.db.set_value("CLI-Deployment", row, {
                "status": "Stopped",
                "running_replicas": 0,
                "last_action": f"Destroyed by {viewer}",
                "last_action_time": now_datetime(),
            })
        if frappe.db.exists("CLI-Namespace", ns):
            frappe.db.set_value("CLI-Namespace", ns, "status", "Terminating")
        _audit(viewer, "down", ns, "Success", f"Portal user '{viewer}' destroyed workspace namespace {ns}")
        frappe.db.commit()
        return {"status": "success", "action": "delete", "namespace": ns}

    def _exec_op(kubectl, kc):
        if act in ("stop", "start", "scale"):
            if act == "stop":
                target = 0
            elif act == "start":
                target = max(1, int(dep.replicas or 2))
            else:
                target = int(replicas if replicas is not None else 2)
                if target < 0 or target > 10:
                    frappe.throw(_("Replicas must be between 0 and 10"), frappe.ValidationError)
            patch = json.dumps({"spec": {"replicas": target}})
            rc, out, err = _run_kubectl(kubectl, kc, ["patch", f"deployment/{app}", "-n", ns, "-p", patch])
            if rc != 0:
                raise RuntimeError(err or out or f"kubectl patch failed ({rc})")
            return target
        else:
            rc, out, err = _run_kubectl(kubectl, kc, ["rollout", "restart", f"deployment/{app}", "-n", ns])
            if rc != 0:
                raise RuntimeError(err or out or f"kubectl rollout restart failed ({rc})")
            return int(dep.replicas or 1)

    target_replicas = _with_ephemeral_kubeconfig(svc, owner_email, ns, _exec_op)

    if act == "stop":
        dep.status = "Stopped"
        dep.running_replicas = 0
        dep.last_action = f"Stopped via Portal by {viewer}"
    elif act == "start":
        dep.status = "Deploying"
        dep.replicas = target_replicas
        dep.last_action = f"Started via Portal by {viewer}"
    elif act == "scale":
        dep.replicas = target_replicas
        dep.status = "Stopped" if target_replicas == 0 else "Deploying"
        if target_replicas == 0:
            dep.running_replicas = 0
        dep.last_action = f"Scaled to {target_replicas} replicas via Portal by {viewer}"
    elif act == "restart":
        dep.status = "Deploying"
        dep.last_action = f"Rolling restart triggered via Portal by {viewer}"

    dep.last_action_time = now_datetime()
    dep.save(ignore_permissions=True)
    _audit(viewer, act, ns, "Success", f"Portal '{act}' on '{app}' ({ns}) by {viewer}")
    frappe.db.commit()

    out_dep = dep.as_dict()
    if not is_admin:
        out_dep.pop("replicas", None)
        out_dep.pop("running_replicas", None)

    return {"status": "success", "action": act, "deployment": out_dep}


@frappe.whitelist(allow_guest=True)
def revoke_session(session_name=None):
    """Revoke a CLI-User Session cleanly (admin or owning user only)."""
    viewer = _resolve_portal_user(required=True)
    if not session_name or not frappe.db.exists("CLI-User Session", session_name):
        frappe.throw(_("Session not found"), frappe.DoesNotExistError)

    sess = frappe.get_doc("CLI-User Session", session_name)
    prof = _user_profile(viewer)
    if not prof["isAdmin"] and (sess.user or "").lower() not in (viewer.lower(), prof["email"]):
        frappe.throw(_("Cannot revoke another user's session"), frappe.PermissionError)

    sess.status = "Revoked"
    sess.save(ignore_permissions=True)
    _audit(viewer, "logout", "", "Success", f"Revoked CLI session {sess.name} for {sess.user}")
    frappe.db.commit()
    return {"status": "success", "session": sess.name}


@frappe.whitelist(allow_guest=True)
def revoke_all_other_sessions():
    """Revoke all active CLI-User Session records for the viewer (keeping the current token active if present)."""
    viewer = _resolve_portal_user(required=True)
    if not viewer or viewer == "Guest":
        frappe.throw(_("Authentication required"), frappe.AuthenticationError)

    prof = _user_profile(viewer)
    curr_token = get_token_from_request() or ""
    active_sessions = frappe.get_all(
        "CLI-User Session",
        filters={"user": ["in", [viewer, prof["email"]]], "status": "Active"},
        fields=["name", "session_token"],
    )

    revoked = 0
    for s in active_sessions:
        if curr_token and s.get("session_token") == curr_token:
            continue
        frappe.db.set_value("CLI-User Session", s["name"], "status", "Revoked")
        revoked += 1

    if revoked > 0:
        _audit(viewer, "logout", "", "Success", f"Revoked {revoked} CLI session(s) for {viewer}")
        frappe.db.commit()

    return {"status": "success", "revokedCount": revoked}


def _to_bool(val, default=False) -> bool:
    if val is None or val == "":
        return default
    if isinstance(val, bool):
        return val
    return str(val).strip().lower() in ("1", "true", "yes", "on")


@frappe.whitelist(allow_guest=True)
def admin_create_user(
    email=None,
    password=None,
    full_name=None,
    role="user",
    max_apps=None,
    max_cpu_m=None,
    max_mem_mi=None,
    max_storage_gi=None,
    max_replicas=None,
    notes="",
):
    """Admin-only: provision a new Frappe + Teleport user with optional custom quotas."""
    viewer, _prof = _require_admin()
    clean_email = (email or "").strip().lower()
    if not clean_email or "@" not in clean_email:
        frappe.throw(_("A valid email address is required"), frappe.ValidationError)

    role_norm = "admin" if str(role or "").strip().lower() == "admin" else "user"
    created_user = _create_frappe_user(clean_email, password, full_name or "", role=role_norm)
    uid = tenant_user_id(created_user)

    teleport_synced = True
    try:
        TeleportM2MService().ensure_teleport_user(created_user, uid)
    except Exception as exc:
        teleport_synced = False
        frappe.logger().warning(f"Teleport user sync skipped for {created_user}: {exc}")

    has_custom = (
        (max_apps is not None and max_apps != "")
        or (max_cpu_m is not None and max_cpu_m != "" and int(max_cpu_m) > 0)
        or (max_mem_mi is not None and max_mem_mi != "" and int(max_mem_mi) > 0)
        or (max_storage_gi is not None and max_storage_gi != "" and int(max_storage_gi) > 0)
        or (max_replicas is not None and max_replicas != "" and int(max_replicas) > 0)
        or bool((notes or "").strip())
    )
    if has_custom:
        quota = set_user_quota(
            created_user,
            max_apps=max_apps,
            max_cpu_m=max_cpu_m,
            max_mem_mi=max_mem_mi,
            max_storage_gi=max_storage_gi,
            max_replicas=max_replicas,
            notes=notes,
            updated_by=viewer,
        )
    else:
        quota = get_user_quota(created_user, created_user)

    _audit(
        viewer,
        "status",
        "",
        "Success",
        f"Admin {viewer} created user {created_user} (role={role_norm}, max_apps={quota['maxApps']})",
    )
    frappe.db.commit()

    return {
        "status": "success",
        "user": created_user,
        "userId": uid,
        "role": role_norm,
        "teleportSynced": teleport_synced,
        "quota": quota,
    }


@frappe.whitelist(allow_guest=True)
def admin_update_user(user_email=None, full_name=None, enabled=None, role=None, password=None):
    """Admin-only: update user profile, role (admin/user), enabled state, or password."""
    viewer, viewer_prof = _require_admin()
    target = _resolve_target_user(user_email)
    if target == "Guest":
        frappe.throw(_("Cannot modify Guest account"), frappe.PermissionError)

    doc = frappe.get_doc("User", target)
    target_email = (doc.email or doc.name).strip().lower()
    is_self = target.lower() == viewer.lower() or target_email == viewer_prof["email"]

    if full_name is not None and str(full_name).strip():
        parts = str(full_name).strip().split(" ", 1)
        doc.first_name = parts[0]
        doc.last_name = parts[1] if len(parts) > 1 else ""

    if enabled is not None and enabled != "":
        next_enabled = 1 if _to_bool(enabled, True) else 0
        if next_enabled == 0 and (target == "Administrator" or is_self):
            frappe.throw(_("Cannot disable Administrator or your own active admin account"), frappe.PermissionError)
        doc.enabled = next_enabled

    if role is not None and str(role).strip():
        role_norm = "admin" if str(role).strip().lower() == "admin" else "user"
        if role_norm != "admin" and (target == "Administrator" or is_self):
            frappe.throw(_("Cannot remove admin privileges from Administrator or your own account"), frappe.PermissionError)
        existing_roles = [r.role for r in (doc.roles or [])]
        if role_norm == "admin":
            if "Desk User" not in existing_roles:
                doc.append("roles", {"role": "Desk User"})
            if "System Manager" not in existing_roles:
                doc.append("roles", {"role": "System Manager"})
        else:
            doc.roles = [r for r in (doc.roles or []) if r.role != "System Manager"]
            if not any(r.role == "Desk User" for r in doc.roles):
                doc.append("roles", {"role": "Desk User"})

    doc.save(ignore_permissions=True)

    if password is not None and str(password).strip():
        pwd = str(password)
        if len(pwd) < 6:
            frappe.throw(_("Password must be at least 6 characters"), frappe.ValidationError)
        from frappe.utils.password import update_password
        update_password(target, pwd)

    if int(doc.enabled or 0) == 0:
        for s_name in frappe.get_all(
            "CLI-User Session",
            filters={"user": ["in", [target, target_email]], "status": "Active"},
            pluck="name",
        ):
            frappe.db.set_value("CLI-User Session", s_name, "status", "Revoked")

    _audit(
        viewer,
        "status",
        "",
        "Success",
        f"Admin {viewer} updated user {target} (enabled={doc.enabled}, role={_user_role(target)})",
    )
    frappe.db.commit()

    return {
        "status": "success",
        "user": target,
        "email": target_email,
        "fullName": doc.full_name,
        "enabled": bool(doc.enabled),
        "role": _user_role(target),
    }


def _delete_user_avatar_files(avatar_dir: str, uid: str) -> None:
    safe_uid = _safe_avatar_uid(uid)
    if not safe_uid:
        return
    for ext in _AVATAR_MIME:
        candidate = os.path.join(avatar_dir, f"{safe_uid}.{ext}")
        if os.path.isfile(candidate):
            try:
                os.remove(candidate)
            except OSError:
                pass


def _resolve_legacy_user_avatar(safe_uid: str):
    """Serve existing Frappe Desk /files/ or /private/files/ user_image through portal route."""
    users = frappe.get_all(
        "User",
        filters={"name": ["not in", ["Guest"]], "user_image": ["like", "/%files/%"]},
        fields=["name", "email", "user_image"],
    )
    img_path = ""
    for u in users:
        em = (u.get("email") or u["name"]).strip().lower()
        if _safe_avatar_uid(tenant_user_id(em)) == safe_uid:
            img_path = (u.get("user_image") or "").strip()
            break
    if not img_path:
        return None

    if img_path.startswith("/private/files/"):
        base_dir = frappe.get_site_path("private", "files")
        rel = img_path[len("/private/files/"):].lstrip("/")
    elif img_path.startswith("/files/"):
        base_dir = frappe.get_site_path("public", "files")
        rel = img_path[len("/files/"):].lstrip("/")
    else:
        return None

    ext = rel.rsplit(".", 1)[-1].lower() if "." in rel else ""
    legacy_mimes = {**_AVATAR_MIME, "gif": "image/gif"}
    mime = legacy_mimes.get(ext)
    if not mime:
        return None

    base_real = os.path.realpath(base_dir)
    target_real = os.path.realpath(os.path.join(base_real, rel))
    if not target_real.startswith(base_real + os.sep) or not os.path.isfile(target_real):
        return None
    return os.path.basename(target_real), mime, target_real


def _send_avatar_file(filename: str, mime: str, fpath: str) -> None:
    with open(fpath, "rb") as fh:
        content = fh.read()
    frappe.response["type"] = "download"
    frappe.response.filename = filename
    frappe.response.filecontent = content
    frappe.response.content_type = mime
    frappe.response.display_content_as = "inline"
    if not hasattr(frappe.local, "response_headers") or frappe.local.response_headers is None:
        frappe.local.response_headers = {}
    frappe.local.response_headers["Cache-Control"] = "private, max-age=3600"


@frappe.whitelist(allow_guest=True)
def user_avatar(uid=None):
    """Serve stored user avatar image inline for authenticated portal users."""
    _resolve_portal_user(required=True)
    safe_uid = _safe_avatar_uid(uid)
    if not safe_uid:
        frappe.throw(_("Avatar not found"), frappe.DoesNotExistError)

    avatar_dir = _avatar_dir()
    for ext, mime in _AVATAR_MIME.items():
        fpath = os.path.join(avatar_dir, f"{safe_uid}.{ext}")
        if os.path.isfile(fpath):
            _send_avatar_file(f"{safe_uid}.{ext}", mime, fpath)
            return

    legacy = _resolve_legacy_user_avatar(safe_uid)
    if legacy:
        fname, mime, fpath = legacy
        _send_avatar_file(fname, mime, fpath)
        return

    frappe.throw(_("Avatar not found"), frappe.DoesNotExistError)


@frappe.whitelist(allow_guest=True)
def mark_notifications_read(ids=None):
    """Persist read notification IDs for the authenticated user across browsers/sessions."""
    viewer = _resolve_portal_user(required=True)
    if not viewer or viewer == "Guest":
        frappe.throw(_("Authentication required"), frappe.AuthenticationError)

    parsed = ids
    if isinstance(parsed, str):
        try:
            parsed = json.loads(parsed)
        except Exception:
            parsed = [s.strip() for s in parsed.split(",") if s.strip()]
    if not isinstance(parsed, list):
        parsed = []

    merged = _get_read_notif_ids(viewer) + [str(x) for x in parsed]
    saved = _save_read_notif_ids(viewer, merged)
    frappe.db.commit()
    return {"status": "success", "readNotifIds": saved}


@frappe.whitelist(allow_guest=True)
def update_my_profile(
    full_name=None,
    phone=None,
    location=None,
    bio=None,
    avatar_base64=None,
    remove_avatar=0,
    current_password=None,
    new_password=None,
):
    """Update the signed-in user's own profile details, password (verified), and avatar photo."""
    viewer = _resolve_portal_user(required=True)
    if not viewer or viewer == "Guest":
        frappe.throw(_("Authentication required"), frappe.AuthenticationError)

    doc = frappe.get_doc("User", viewer)
    email = (doc.email or doc.name).strip().lower()
    uid = _safe_avatar_uid(tenant_user_id(email))

    if full_name is not None:
        cleaned_name = str(full_name).strip()[:140]
        if not cleaned_name:
            frappe.throw(_("Full name cannot be empty"), frappe.ValidationError)
        parts = cleaned_name.split(" ", 1)
        doc.first_name = parts[0]
        doc.last_name = parts[1] if len(parts) > 1 else ""

    if phone is not None:
        cleaned_phone = str(phone).strip()[:40]
        doc.mobile_no = cleaned_phone
        doc.phone = cleaned_phone

    if location is not None:
        doc.location = str(location).strip()[:120]

    if bio is not None:
        doc.bio = str(bio).strip()[:500]

    avatar_dir = _avatar_dir()
    if _to_bool(remove_avatar, False):
        _delete_user_avatar_files(avatar_dir, uid)
        doc.user_image = ""
    elif avatar_base64 is not None and str(avatar_base64).strip():
        raw = str(avatar_base64).strip()
        m = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$", raw, re.IGNORECASE | re.DOTALL)
        if not m:
            frappe.throw(_("Profile image must be a valid PNG, JPG, or WebP upload"), frappe.ValidationError)
        fmt = m.group(1).lower()
        ext = "jpg" if fmt == "jpeg" else fmt
        try:
            img_bytes = base64.b64decode(re.sub(r"\s+", "", m.group(2)), validate=True)
        except Exception:
            frappe.throw(_("Invalid base64 image payload"), frappe.ValidationError)

        if len(img_bytes) > 2 * 1024 * 1024:
            frappe.throw(_("Profile image must be 2 MB or smaller"), frappe.ValidationError)

        valid_magic = (
            (ext == "png" and img_bytes.startswith(b"\x89PNG\r\n\x1a\n"))
            or (ext == "jpg" and img_bytes.startswith(b"\xff\xd8\xff"))
            or (ext == "webp" and len(img_bytes) >= 12 and img_bytes[:4] == b"RIFF" and img_bytes[8:12] == b"WEBP")
        )
        if not valid_magic:
            frappe.throw(_("Uploaded file does not match PNG, JPG, or WebP format"), frappe.ValidationError)

        _delete_user_avatar_files(avatar_dir, uid)
        out_path = os.path.join(avatar_dir, f"{uid}.{ext}")
        with open(out_path, "wb") as fh:
            fh.write(img_bytes)
        doc.user_image = f"/api/method/idli_cli.api.portal.user_avatar?uid={uid}&v={int(time.time())}"

    if new_password is not None and str(new_password).strip():
        pwd = str(new_password)
        if not current_password:
            frappe.throw(_("Current password is required to set a new password"), frappe.ValidationError)
        from frappe.utils.password import check_password, update_password

        try:
            check_password(viewer, str(current_password))
        except frappe.AuthenticationError:
            frappe.throw(_("Current password is incorrect"), frappe.AuthenticationError)

        if len(pwd) < 6:
            frappe.throw(_("New password must be at least 6 characters"), frappe.ValidationError)
        doc.save(ignore_permissions=True)
        update_password(viewer, pwd)
    else:
        doc.save(ignore_permissions=True)

    _audit(viewer, "status", "", "Success", f"User {viewer} updated profile details")
    frappe.db.commit()

    return {
        "status": "success",
        "viewer": _user_profile(viewer),
    }


@frappe.whitelist(allow_guest=True)
def admin_delete_user(user_email=None, teardown_apps=1):
    """Admin-only: remove a user, optionally tear down all their K3s namespaces, and clean up sessions/quotas."""
    viewer, viewer_prof = _require_admin()
    target = _resolve_target_user(user_email)
    doc = frappe.get_doc("User", target)
    target_email = (doc.email or doc.name).strip().lower()
    is_self = target.lower() == viewer.lower() or target_email == viewer_prof["email"]

    if target in ("Administrator", "Guest") or is_self:
        frappe.throw(_("Cannot remove Administrator, Guest, or your own account"), frappe.PermissionError)

    uid = tenant_user_id(target_email)
    do_teardown = _to_bool(teardown_apps, True)
    torn_down = []
    warnings = []

    ns_rows = frappe.get_all(
        "CLI-Namespace",
        fields=["name", "namespace_name", "owner_user", "status"],
    )
    user_namespaces = []
    for row in ns_rows:
        owner_val = (row.get("owner_user") or "").strip().lower()
        ns_name = row.get("namespace_name") or ""
        if owner_val in (target.lower(), target_email) or ns_name.startswith(f"saas-{uid}-"):
            user_namespaces.append(row)

    if do_teardown:
        svc = TeleportM2MService()
        for row in user_namespaces:
            ns_name = row["namespace_name"]
            if ns_name.startswith("saas-") and row.get("status") == "Active":
                try:
                    svc.delete_tenant_namespace(ns_name)
                    torn_down.append(ns_name)
                except Exception as exc:
                    warnings.append(f"{ns_name}: {exc}")
            frappe.db.set_value("CLI-Namespace", row["name"], "status", "Terminating")

        for dep_name in frappe.get_all(
            "CLI-Deployment",
            filters={"user": ["in", [target, target_email]]},
            pluck="name",
        ):
            frappe.db.set_value("CLI-Deployment", dep_name, {
                "status": "Stopped",
                "running_replicas": 0,
                "last_action": f"User removed by {viewer}",
                "last_action_time": now_datetime(),
            })

    sync_saas_gateway_prune(user_id=uid, email=target_email, delete_user=True)

    for s_name in frappe.get_all(
        "CLI-User Session",
        filters={"user": ["in", [target, target_email]]},
        pluck="name",
    ):
        frappe.delete_doc("CLI-User Session", s_name, ignore_permissions=True, force=True, delete_permanently=True)

    delete_user_quota(target)
    if target_email != target.lower():
        delete_user_quota(target_email)

    frappe.delete_doc("User", target, force=True, ignore_permissions=True, delete_permanently=True)
    _audit(
        viewer,
        "down",
        "",
        "Success",
        f"Admin {viewer} removed user {target} (tornDown={len(torn_down)})",
    )
    frappe.db.commit()

    return {
        "status": "success",
        "deletedUser": target,
        "tornDownNamespaces": torn_down,
        "warnings": warnings,
    }


@frappe.whitelist(allow_guest=True)
def admin_update_user_quota(
    user_email=None,
    max_apps=None,
    max_cpu_m=None,
    max_mem_mi=None,
    max_storage_gi=None,
    max_replicas=None,
    notes=None,
    reset_to_default=0,
    sync_k8s=1,
):
    """Admin-only: update per-user (or __default__) app slot and K3s compute quotas dynamically."""
    viewer, _prof = _require_admin()
    raw_target = (user_email or "").strip()
    if raw_target == "__default__":
        quota = set_user_quota(
            "__default__",
            max_apps=max_apps,
            max_cpu_m=max_cpu_m,
            max_mem_mi=max_mem_mi,
            max_storage_gi=max_storage_gi,
            max_replicas=max_replicas,
            notes=notes,
            updated_by=viewer,
        )
        _audit(
            viewer,
            "env-update",
            "",
            "Success",
            f"Admin {viewer} updated global default quota (max_apps={quota['maxApps']})",
        )
        frappe.db.commit()
        return {"status": "success", "user": "__default__", "quota": quota, "syncedNamespaces": [], "warnings": []}

    target = _resolve_target_user(raw_target)
    doc = frappe.get_doc("User", target)
    target_email = (doc.email or doc.name).strip().lower()
    uid = tenant_user_id(target_email)

    if _to_bool(reset_to_default, False):
        delete_user_quota(target)
        if target_email != target.lower():
            delete_user_quota(target_email)
        quota = get_user_quota(target, target_email)
        _audit(
            viewer,
            "env-update",
            "",
            "Success",
            f"Admin {viewer} reset {target} quota to global default ({quota['maxApps']} apps)",
        )
        frappe.db.commit()
        return {"status": "success", "user": target, "quota": quota, "syncedNamespaces": [], "warnings": []}

    quota = set_user_quota(
        target_email if "@" in target_email else target.lower(),
        max_apps=max_apps,
        max_cpu_m=max_cpu_m,
        max_mem_mi=max_mem_mi,
        max_storage_gi=max_storage_gi,
        max_replicas=max_replicas,
        notes=notes,
        updated_by=viewer,
    )
    if target.lower() != target_email:
        delete_user_quota(target.lower())

    synced_ns = []
    warnings = []
    if _to_bool(sync_k8s, True):
        try:
            synced_ns, warnings = sync_user_k8s_resource_quotas(TeleportM2MService(), target_email, uid, quota)
        except Exception as exc:
            warnings.append(str(exc))

    _audit(
        viewer,
        "env-update",
        "",
        "Success",
        f"Admin {viewer} set quota for {target} (max_apps={quota['maxApps']}, cpu={quota['maxCpuM']}m, mem={quota['maxMemMi']}Mi)",
    )
    frappe.db.commit()

    return {
        "status": "success",
        "user": target,
        "email": target_email,
        "quota": quota,
        "syncedNamespaces": synced_ns,
        "warnings": warnings,
    }


@frappe.whitelist(allow_guest=True)
def admin_update_default_quota(max_apps=None, max_cpu_m=None, max_mem_mi=None, max_storage_gi=None, max_replicas=None):
    """Admin-only convenience endpoint to update global default quotas."""
    return admin_update_user_quota(
        user_email="__default__",
        max_apps=max_apps,
        max_cpu_m=max_cpu_m,
        max_mem_mi=max_mem_mi,
        max_storage_gi=max_storage_gi,
        max_replicas=max_replicas,
    )

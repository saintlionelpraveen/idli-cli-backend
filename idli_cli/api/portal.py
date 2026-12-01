import json
import os
import subprocess
import tempfile
import urllib.request
from datetime import timedelta
import frappe
from frappe import _
from frappe.utils import get_datetime, now_datetime
from idli_cli.api.auth import (
    _issue_session,
    _user_role,
    cli_logout,
    cli_register_api,
    get_token_from_request,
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

    try:
        rc_n, out_n, _ = _run_kubectl(kubectl, tbot_kc, ["get", "nodes", "-o", "json"], timeout=8)
        rc_nm, out_nm, _ = _run_kubectl(kubectl, tbot_kc, ["get", "--raw", "/apis/metrics.k8s.io/v1beta1/nodes"], timeout=8)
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
        rc_p, out_p, _ = _run_kubectl(kubectl, tbot_kc, ["get", "pods", "-A", "-o", "json"], timeout=10)
        rc_pm, out_pm, _ = _run_kubectl(kubectl, tbot_kc, ["get", "--raw", "/apis/metrics.k8s.io/v1beta1/pods"], timeout=8)
        rc_rq, out_rq, _ = _run_kubectl(kubectl, tbot_kc, ["get", "resourcequotas", "-A", "-o", "json"], timeout=8)
        rc_pvc, out_pvc, _ = _run_kubectl(kubectl, tbot_kc, ["get", "persistentvolumeclaims", "-A", "-o", "json"], timeout=8)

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


def _user_profile(user: str) -> dict:
    doc = frappe.db.get_value(
        "User",
        user,
        ["name", "email", "full_name", "user_type", "enabled"],
        as_dict=True,
    ) or {"name": user, "email": user, "full_name": user}
    email = (doc.get("email") or user).strip().lower()
    role = _user_role(user)
    return {
        "user": user,
        "email": email,
        "fullName": (doc.get("full_name") or email.split("@")[0]).strip(),
        "userId": tenant_user_id(email),
        "role": role,
        "isAdmin": role == "admin",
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
        gov_path = os.path.join(frappe.get_site_path(".."), "bench_governance.json")
        if os.path.exists(gov_path):
            with open(gov_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return int(data.get("global_limits", {}).get("default_max_apps", 5) or 5)
    except Exception:
        pass
    return 5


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
    prof = _user_profile(user)
    prof["authenticated"] = True
    prof["maxApps"] = _max_apps_limit()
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

    prof = _user_profile(user)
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
        "maxApps": _max_apps_limit(),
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
    except Exception:
        pass
    prof = _user_profile(user)
    return {
        "authenticated": True,
        "token": res["token"],
        "expires_at": res["expires_at"],
        "maxApps": _max_apps_limit(),
        "csrfToken": _csrf_token(),
        **prof,
    }


@frappe.whitelist(allow_guest=True)
def portal_logout():
    """Log out active Frappe cookie session and revoke bearer CLI session if present."""
    res = cli_logout()
    try:
        if getattr(frappe.session, "user", None) and frappe.session.user != "Guest":
            frappe.local.login_manager.logout()
    except Exception:
        pass
    if isinstance(res, dict):
        res["csrfToken"] = _csrf_token()
    return res


def _build_workspaces_list(viewer_prof: dict, all_namespaces: list[dict], latest_deps: list[dict], all_deps: list[dict], max_apps: int) -> list[dict]:
    user_meta = {}
    users = frappe.get_all(
        "User",
        filters={"enabled": 1, "name": ["not in", ["Guest"]]},
        fields=["name", "email", "full_name", "user_type"],
    )
    for u in users:
        em = (u.get("email") or u["name"]).strip().lower()
        key = u["name"].lower()
        info = {
            "user": u["name"],
            "email": em,
            "fullName": (u.get("full_name") or em.split("@")[0]).strip(),
            "userId": tenant_user_id(em),
            "role": _user_role(u["name"]),
            "namespaces": [],
            "activeApps": 0,
            "deployedApps": 0,
            "runningReplicas": 0,
            "totalDeploys": 0,
            "deployedDeploys": 0,
            "failedDeploys": 0,
            "maxApps": max_apps,
        }
        user_meta[key] = info
        user_meta[em] = info

    seen_ids = set()
    workspaces = []

    def get_ws(owner_key: str):
        k = (owner_key or "").strip().lower()
        if not k:
            return None
        ws = user_meta.get(k)
        if not ws:
            ws = {
                "user": owner_key,
                "email": k,
                "fullName": k.split("@")[0],
                "userId": tenant_user_id(k),
                "role": "user",
                "namespaces": [],
                "activeApps": 0,
                "deployedApps": 0,
                "runningReplicas": 0,
                "totalDeploys": 0,
                "deployedDeploys": 0,
                "failedDeploys": 0,
                "maxApps": max_apps,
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
        ws["quotaLeft"] = max(0, max_apps - int(ws.get("activeApps") or 0))
        completed = ws["deployedDeploys"] + ws["failedDeploys"]
        ws["successRatePct"] = round((ws["deployedDeploys"] / completed) * 100.0, 1) if completed > 0 else (100.0 if ws["deployedDeploys"] > 0 else 0.0)
        if not viewer_prof["isAdmin"]:
            ws.pop("runningReplicas", None)
        return ws

    if viewer_prof["isAdmin"]:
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

    return workspaces


@frappe.whitelist(allow_guest=True)
def portal_bootstrap(workspace=None, include_history=0):
    """
    Single bootstrap endpoint for the React UI.
    - Admin ('System Manager') has cluster-wide visibility across all workspaces & users.
    - Standard users strictly see ONLY their own isolated workspace, deployments, sessions & audits.
    """
    viewer = _resolve_portal_user(required=True)
    prof = _user_profile(viewer)
    is_admin = prof["isAdmin"]
    max_apps = _max_apps_limit()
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

    workspaces = _build_workspaces_list(prof, visible_namespaces, latest_deps, visible_deps_all, max_apps)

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

    return {
        "viewer": {**prof, "maxApps": max_apps},
        "activeWorkspace": active_ws,
        "workspaces": workspaces,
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
            rc_d, out_d, err_d = _run_kubectl(kubectl, kc, ["get", "deployment", app, "-n", ns, "-o", "json"])
            if rc_d != 0 and dep.helm_release_name and dep.helm_release_name != app:
                rc_d, out_d, err_d = _run_kubectl(kubectl, kc, ["get", "deployment", dep.helm_release_name, "-n", ns, "-o", "json"])

            desired, ready = int(dep.replicas or 0), int(dep.running_replicas or 0)
            dep_exists = False
            if rc_d == 0 and out_d:
                dep_exists = True
                dj = json.loads(out_d)
                desired = int(dj.get("spec", {}).get("replicas", 0))
                ready = int(dj.get("status", {}).get("readyReplicas", 0))

            _, out_p, _ = _run_kubectl(kubectl, kc, ["get", "pods", "-n", ns, "-o", "json"])
            pods = _parse_pods_summary(out_p)

            _, out_ing, _ = _run_kubectl(kubectl, kc, ["get", "ingress", "-n", ns, "-o", "json"])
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
            rc_pm, out_pm, _ = _run_kubectl(kubectl, kc, ["get", "--raw", f"/apis/metrics.k8s.io/v1beta1/namespaces/{ns}/pods"], timeout=8)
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
            _, out_rq, _ = _run_kubectl(kubectl, kc, ["get", "resourcequotas", "-n", ns, "-o", "json"], timeout=8)
            if out_rq:
                try:
                    for rq in json.loads(out_rq).get("items", []):
                        hard = rq.get("status", {}).get("hard") or rq.get("spec", {}).get("hard") or {}
                        cpu_limit_m = max(cpu_limit_m, _parse_cpu_m(hard.get("limits.cpu")))
                        mem_limit_mi = max(mem_limit_mi, _parse_mem_mi(hard.get("limits.memory")))
                except Exception:
                    pass

            _, out_pvc, _ = _run_kubectl(kubectl, kc, ["get", "pvc", "-n", ns, "-o", "json"], timeout=8)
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
            _, out_ev, _ = _run_kubectl(kubectl, kc, ["get", "events", "-n", ns, "--sort-by=.lastTimestamp", "-o", "json"], timeout=8)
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

            rc_l, out_l, err_l = _run_kubectl(kubectl, kc, ["logs", f"deployment/{app}", "-n", ns, f"--tail={tail}", "--all-containers=true"], timeout=15)
            logs_txt = out_l if rc_l == 0 else (err_l or dep.rollout_log or "No pod logs available yet.")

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

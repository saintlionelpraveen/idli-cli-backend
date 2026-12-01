import json
import os
import subprocess
import tempfile
import frappe
from frappe import _
from frappe.utils import now_datetime
from idli_cli.api.auth import (
    _issue_session,
    _user_role,
    cli_logout,
    cli_register_api,
    get_token_from_request,
)
from idli_cli.services.teleport import TeleportM2MService, tenant_user_id

VALID_ACTIONS = {"scale", "stop", "start", "restart", "delete"}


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


def _build_workspaces_list(viewer_prof: dict, all_namespaces: list[dict], latest_deps: list[dict], max_apps: int) -> list[dict]:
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

    if viewer_prof["isAdmin"]:
        for ws in user_meta.values():
            uid = ws["user"].lower()
            if uid in seen_ids:
                continue
            seen_ids.add(uid)
            # Include users that either have namespaces/deployments or are System Users (excluding Guest)
            if ws["namespaces"] or ws["deployedApps"] or uid == viewer_prof["user"].lower():
                workspaces.append(ws)
        workspaces.sort(key=lambda w: (-w["deployedApps"], -len(w["namespaces"]), w["email"]))
    else:
        own = get_ws(viewer_prof["user"]) or get_ws(viewer_prof["email"])
        if own:
            workspaces.append(own)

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

    workspaces = _build_workspaces_list(prof, visible_namespaces, latest_deps, max_apps)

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
        scoped_ns = [
            n for n in ns_source
            if (n.get("owner_user") or "").lower() == active_ws or n["namespace_name"].startswith(f"saas-{target_uid}-")
        ]
    else:
        scoped_deps = deps_source
        scoped_ns = ns_source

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

    # Cluster Nodes (live best-effort via Teleport topology-reader)
    nodes = []
    try:
        svc = TeleportM2MService()
        probe_email = prof["email"]
        probe_ns = f"saas-{prof['userId']}-default"
        def _get_nodes(kubectl, kc):
            rc, out, _ = _run_kubectl(kubectl, kc, ["get", "nodes", "-o", "json"], timeout=8)
            if rc != 0 or not out:
                return []
            res = []
            for n in json.loads(out).get("items", []):
                meta = n.get("metadata", {})
                labels = meta.get("labels", {})
                roles = [k.replace("node-role.kubernetes.io/", "") for k in labels if k.startswith("node-role.kubernetes.io/")]
                conds = {c["type"]: c["status"] for c in (n.get("status", {}).get("conditions") or [])}
                addrs = {a["type"]: a["address"] for a in (n.get("status", {}).get("addresses") or [])}
                res.append({
                    "name": meta.get("name"),
                    "ready": conds.get("Ready") == "True",
                    "roles": roles or ["worker"],
                    "ip": addrs.get("InternalIP", "-"),
                    "version": n.get("status", {}).get("nodeInfo", {}).get("kubeletVersion", ""),
                })
            return res
        nodes = _with_ephemeral_kubeconfig(svc, probe_email, probe_ns, _get_nodes)
    except Exception as exc:
        frappe.logger().warning(f"portal_bootstrap node topology check skipped: {exc}")

    return {
        "viewer": {**prof, "maxApps": max_apps},
        "activeWorkspace": active_ws,
        "workspaces": workspaces,
        "deployments": scoped_deps,
        "namespaces": scoped_ns,
        "auditLogs": audit_logs,
        "sessions": sessions,
        "nodes": nodes,
    }


@frappe.whitelist(allow_guest=True)
def deployment_live_detail(name=None, log_lines=100):
    """Fetch live K3s pods, ingress/HPA/PDB summary, and container logs via Teleport M2M."""
    viewer = _resolve_portal_user(required=True)
    if not name or not frappe.db.exists("CLI-Deployment", name):
        frappe.throw(_("Deployment not found"), frappe.DoesNotExistError)

    dep = frappe.get_doc("CLI-Deployment", name)
    _check_deployment_access(dep, viewer)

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
            "deployment": dep.as_dict(),
            "liveAvailable": False,
            "reason": "Legacy non-M2M namespace (live inspection via Teleport M2M applies to saas-* workloads).",
            "pods": [],
            "logs": dep.rollout_log or "",
            "auditEvents": audit_events,
        }

    svc = TeleportM2MService()
    try:
        # Check whether target namespace exists before tenant-scoped RBAC lookup
        # (missing K8s namespaces surface as Forbidden under namespace RoleBindings)
        try:
            tbot_kc = svc._tbot_kubeconfig()
            rc_ns, _, _ = _run_kubectl(svc._kubectl_bin(), tbot_kc, ["get", "namespace", ns], timeout=10)
            if rc_ns != 0:
                return {
                    "deployment": dep.as_dict(),
                    "liveAvailable": False,
                    "reason": f"Namespace '{ns}' does not currently exist in K3s (workload already torn down or not yet provisioned).",
                    "pods": [],
                    "hosts": [],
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

            rc_l, out_l, err_l = _run_kubectl(kubectl, kc, ["logs", f"deployment/{app}", "-n", ns, f"--tail={tail}", "--all-containers=true"], timeout=15)
            logs_txt = out_l if rc_l == 0 else (err_l or dep.rollout_log or "No pod logs available yet.")

            return {
                "depExists": dep_exists,
                "desired": desired,
                "ready": ready,
                "pods": pods,
                "hosts": hosts,
                "logs": logs_txt,
                "err": err_d if not dep_exists else "",
            }

        live = _with_ephemeral_kubeconfig(svc, owner_email, ns, _inspect)

        if live["depExists"]:
            new_status = "Stopped" if live["desired"] == 0 else ("Deployed" if live["ready"] > 0 else "Deploying")
            frappe.db.set_value("CLI-Deployment", dep.name, {
                "replicas": live["desired"],
                "running_replicas": live["ready"],
                "status": new_status,
            })
            frappe.db.commit()
            dep.reload()

        return {
            "deployment": dep.as_dict(),
            "liveAvailable": live["depExists"],
            "reason": "" if live["depExists"] else (live["err"] or "Deployment not currently active in cluster"),
            "pods": live["pods"],
            "hosts": live.get("hosts", []),
            "logs": live["logs"],
            "auditEvents": audit_events,
        }
    except Exception as exc:
        return {
            "deployment": dep.as_dict(),
            "liveAvailable": False,
            "reason": str(exc),
            "pods": [],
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
        dep.last_action = f"Started ({target_replicas} replicas) via Portal by {viewer}"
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

    return {"status": "success", "action": act, "deployment": dep.as_dict()}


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

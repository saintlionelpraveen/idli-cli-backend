import re
import frappe
from frappe import _
from frappe.utils import now_datetime
from idli_cli.api.auth import get_token_from_request, touch_session_last_active
from idli_cli.services.quotas import count_user_active_apps, get_user_quota, sync_saas_gateway_prune
from idli_cli.services.teleport import TeleportM2MService, require_m2m_secret, tenant_user_id


def sanitize_k8s_namespace(raw: str) -> str:
    """Sanitize raw string into a valid Kubernetes RFC-1123 DNS label."""
    if not raw:
        return "default"
    s = str(raw).lower()
    s = s.replace("_", "-").replace(".", "-").replace(" ", "-")
    s = re.sub(r"[^a-z0-9-]", "", s).strip("-")
    if not s:
        return "default"
    return s[:63].rstrip("-")


def sanitize_app_slug(raw: str) -> str:
    s = (raw or "").strip().lower().replace("_", "-")
    s = re.sub(r"[^a-z0-9-]+", "-", s)
    s = re.sub(r"-+", "-", s).strip("-")[:26].rstrip("-")
    if not s:
        s = "app"
    if s[0].isdigit():
        s = ("a-" + s)[:26].rstrip("-")
    return s


def authenticate_cli_request(token=None):
    """Validate active CLI session token and return the enabled Frappe user email."""
    session_token = get_token_from_request(token)
    if not session_token:
        frappe.throw(_("Authentication required. Please log in first."), frappe.AuthenticationError)

    sessions = frappe.get_all(
        "CLI-User Session",
        filters={"session_token": session_token, "status": "Active"},
        fields=["name", "user", "expires_at", "last_active"],
    )
    if not sessions:
        frappe.throw(_("Invalid or expired session. Please sign in again."), frappe.AuthenticationError)

    session = sessions[0]
    if now_datetime() > session.expires_at:
        frappe.db.set_value("CLI-User Session", session.name, "status", "Expired")
        frappe.db.commit()
        frappe.throw(_("Session has expired. Please sign in again."), frappe.AuthenticationError)

    if not frappe.db.get_value("User", session.user, "enabled"):
        frappe.throw(_("User account is disabled in Frappe."), frappe.AuthenticationError)

    touch_session_last_active(session.name, session.get("last_active"))
    return session.user


@frappe.whitelist(allow_guest=True)
def request_kubeconfig(app_name=None, namespace=None, cluster=None, token=None):
    """Locked M2M-only wrapper for backward compatibility; refuses direct user calls."""
    return request_m2m_kubeconfig(app_name=app_name, namespace=namespace, cluster=cluster, token=token)


@frappe.whitelist(allow_guest=True)
def request_m2m_kubeconfig(app_name=None, slug=None, namespace=None, cluster=None, token=None, max_apps=5, ensure_ns=1):
    """
    Machine-to-Machine endpoint called ONLY by idlistack-saas-api.
    1. Verifies M2M Control Plane secret + active Frappe user session.
    2. Enforces quota and tenant namespace ownership in Frappe.
    3. Provisions isolated Namespace + RoleBinding via Teleport tbot (if ensure_ns=1).
    4. Mints a 10-minute Teleport Proxy kubeconfig scoped to that user's K8s identity.
    5. Logs every mint event to CLI-Audit Log. Never exposes kubeconfig to end users.
    """
    require_m2m_secret()
    user = authenticate_cli_request(token)
    uid = tenant_user_id(user)
    app_slug = sanitize_app_slug(slug or app_name or "app")
    ensure_flag = str(ensure_ns).strip().lower() not in ("0", "false", "no")
    service = TeleportM2MService()

    if not ensure_flag:
        # Session-scoped ephemeral Teleport kubeconfig for reading pods/logs/env across user's namespaces
        dummy_ns = sanitize_k8s_namespace(namespace or f"saas-{uid}-{app_slug}")
        if not dummy_ns.startswith(f"saas-{uid}-"):
            dummy_ns = f"saas-{uid}-default"
        result = service.mint_kubeconfig_only(
            user=user,
            target_namespace=dummy_ns,
            cluster_name=cluster,
            user_id=uid,
            ensure_user=True,
        )
        return {
            "status": "success",
            "kubeconfig": result["kubeconfig"],
            "namespace": dummy_ns,
            "userId": uid,
            "expires_in_seconds": result["expires_in_seconds"],
        }

    target_namespace = sanitize_k8s_namespace(namespace or f"saas-{uid}-{app_slug}")
    if not target_namespace.startswith(f"saas-{uid}-"):
        frappe.throw(_("Cross-tenant namespace access denied: {0}").format(target_namespace), frappe.PermissionError)

    user_email = (frappe.db.get_value("User", user, "email") or user).strip().lower()
    quota = get_user_quota(user, user_email)
    max_apps_int = int(quota["maxApps"])

    ns_exists = frappe.db.exists("CLI-Namespace", target_namespace)
    if ns_exists:
        ns_doc = frappe.get_doc("CLI-Namespace", target_namespace)
        if ns_doc.owner_user != user and "System Manager" not in frappe.get_roles(user):
            frappe.get_doc({
                "doctype": "CLI-Audit Log",
                "user": user,
                "action": "get-kubeconfig",
                "target_namespace": target_namespace,
                "status": "Denied",
                "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
                "timestamp": now_datetime(),
                "details": f"Denied M2M access to {target_namespace}",
            }).insert(ignore_permissions=True)
            frappe.db.commit()
            frappe.throw(_("Access denied for namespace {0}").format(target_namespace), frappe.PermissionError)
        if ns_doc.status != "Active":
            active_cnt = count_user_active_apps(user, user_email, uid)
            is_sys_mgr = "System Manager" in frappe.get_roles(user)
            if active_cnt >= max_apps_int and (not is_sys_mgr or quota["isCustomQuota"] or max_apps_int == 0):
                frappe.throw(
                    _("Quota reached: maximum {0} apps per account (delete an old app first)").format(max_apps_int),
                    frappe.PermissionError,
                )
            ns_doc.status = "Active"
            ns_doc.save(ignore_permissions=True)
    else:
        active_cnt = count_user_active_apps(user, user_email, uid)
        is_sys_mgr = "System Manager" in frappe.get_roles(user)
        if active_cnt >= max_apps_int and (not is_sys_mgr or quota["isCustomQuota"] or max_apps_int == 0):
            frappe.throw(
                _("Quota reached: maximum {0} apps per account (delete an old app first)").format(max_apps_int),
                frappe.PermissionError,
            )
        cluster_info = service.get_cluster_info(cluster)
        frappe.get_doc({
            "doctype": "CLI-Namespace",
            "namespace_name": target_namespace,
            "cluster": cluster_info.get("name") or cluster_info.get("cluster_name") or "k3s-default",
            "owner_user": user,
            "status": "Active",
            "teleport_role": "idlistack-tenant-m2m",
        }).insert(ignore_permissions=True)
        frappe.db.commit()

    result = service.generate_scoped_kubeconfig(
        user=user,
        target_namespace=target_namespace,
        cluster_name=cluster,
        user_id=uid,
        slug=app_slug,
    )

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": user,
        "action": "get-kubeconfig",
        "target_namespace": target_namespace,
        "status": "Success",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"M2M issued ephemeral Teleport kubeconfig for '{app_slug}' (user={uid}, ttl={result['expires_in_seconds']}s)",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {
        "status": "success",
        "kubeconfig": result["kubeconfig"],
        "namespace": target_namespace,
        "userId": uid,
        "expires_in_seconds": result["expires_in_seconds"],
    }


@frappe.whitelist(allow_guest=True)
def m2m_record_deployment(app_name=None, slug=None, namespace=None, image_tag=None, status="Deployed", access_url="", replicas=1, running_replicas=1, rollout_log="", token=None):
    """Records a completed M2M deployment into Frappe CLI-Deployment and CLI-Audit Log."""
    require_m2m_secret()
    user = authenticate_cli_request(token)
    uid = tenant_user_id(user)
    app_slug = sanitize_app_slug(slug or app_name or "app")
    target_namespace = sanitize_k8s_namespace(namespace or f"saas-{uid}-{app_slug}")
    if not target_namespace.startswith(f"saas-{uid}-"):
        frappe.throw(_("Invalid namespace ownership"), frappe.PermissionError)

    if not frappe.db.exists("CLI-Namespace", target_namespace):
        cluster_info = TeleportM2MService().get_cluster_info()
        frappe.get_doc({
            "doctype": "CLI-Namespace",
            "owner": user,
            "namespace_name": target_namespace,
            "cluster": cluster_info.get("name") or cluster_info.get("cluster_name") or "k3s-default",
            "owner_user": user,
            "status": "Active",
            "teleport_role": "idlistack-tenant-m2m",
        }).insert(ignore_permissions=True)

    dep_doc = frappe.get_doc({
        "doctype": "CLI-Deployment",
        "owner": user,
        "app_name": app_name or app_slug,
        "cli_namespace": target_namespace,
        "user": user,
        "image_tag": image_tag or "latest",
        "helm_release_name": app_slug,
        "status": status,
        "replicas": int(replicas or 1),
        "running_replicas": int(running_replicas or 0),
        "access_url": access_url or "",
        "deployed_at": now_datetime(),
        "rollout_log": (rollout_log or "")[:65000],
    })
    dep_doc.insert(ignore_permissions=True)

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "owner": user,
        "user": user,
        "action": "deploy",
        "target_namespace": target_namespace,
        "status": "Success" if status in ("Deployed", "Running") else "Error",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"M2M Teleport deploy '{app_slug}' -> {status} ({access_url})",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {"status": "success", "deployment_id": dep_doc.name}


@frappe.whitelist(allow_guest=True)
def m2m_teardown_namespace(app_name=None, slug=None, namespace=None, token=None):
    """Deletes a tenant namespace via Teleport tbot and marks Frappe records Stopped/Terminating."""
    require_m2m_secret()
    user = authenticate_cli_request(token)
    uid = tenant_user_id(user)
    app_slug = sanitize_app_slug(slug or app_name or "app")
    target_namespace = sanitize_k8s_namespace(namespace or f"saas-{uid}-{app_slug}")

    if not target_namespace.startswith(f"saas-{uid}-"):
        frappe.throw(_("Forbidden: namespace does not belong to user"), frappe.PermissionError)

    if frappe.db.exists("CLI-Namespace", target_namespace):
        ns_doc = frappe.get_doc("CLI-Namespace", target_namespace)
        if ns_doc.owner_user != user and "System Manager" not in frappe.get_roles(user):
            frappe.throw(_("Forbidden"), frappe.PermissionError)

    TeleportM2MService().delete_tenant_namespace(target_namespace)
    sync_saas_gateway_prune(user_id=uid, email=user, slug=app_slug, namespace=target_namespace)

    deps = frappe.get_all("CLI-Deployment", filters={"cli_namespace": target_namespace}, fields=["name"])
    for dep in deps:
        frappe.db.set_value("CLI-Deployment", dep.name, "status", "Stopped")

    if frappe.db.exists("CLI-Namespace", target_namespace):
        frappe.db.set_value("CLI-Namespace", target_namespace, "status", "Terminating")

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "owner": user,
        "user": user,
        "action": "down",
        "target_namespace": target_namespace,
        "status": "Success",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"M2M teardown via Teleport tbot for {target_namespace}",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {"status": "success", "namespace": target_namespace}


@frappe.whitelist(allow_guest=True)
def record_deployment(app_name, namespace, image_tag, helm_release_name, status, access_url=None, rollout_log=None, token=None):
    """Legacy wrapper — requires M2M secret so only Control Plane updates deployment records."""
    require_m2m_secret()
    user = authenticate_cli_request(token)
    target_namespace = sanitize_k8s_namespace(namespace or app_name)
    clean_app = app_name or target_namespace.replace("idlistack-", "", 1)

    if not frappe.db.exists("CLI-Namespace", target_namespace):
        cluster_info = TeleportM2MService().get_cluster_info()
        frappe.get_doc({
            "doctype": "CLI-Namespace",
            "owner": user,
            "namespace_name": target_namespace,
            "cluster": cluster_info.get("name") or cluster_info.get("cluster_name"),
            "owner_user": user,
            "status": "Active",
        }).insert(ignore_permissions=True)
        frappe.db.commit()

    dep_doc = frappe.get_doc({
        "doctype": "CLI-Deployment",
        "owner": user,
        "app_name": clean_app,
        "cli_namespace": target_namespace,
        "user": user,
        "image_tag": image_tag,
        "helm_release_name": helm_release_name or clean_app,
        "status": status,
        "access_url": access_url or "",
        "deployed_at": now_datetime(),
        "rollout_log": (rollout_log or "")[:65000],
    })
    dep_doc.insert(ignore_permissions=True)

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "owner": user,
        "user": user,
        "action": "deploy",
        "target_namespace": target_namespace,
        "status": "Success" if status == "Deployed" else "Error",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"Application '{clean_app}' status: {status} at URL {access_url or 'N/A'}",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {"status": "success", "deployment_id": dep_doc.name}


@frappe.whitelist(allow_guest=True)
def record_teardown(app_name, namespace=None, token=None):
    """Legacy wrapper — requires M2M secret."""
    require_m2m_secret()
    user = authenticate_cli_request(token)
    target_namespace = sanitize_k8s_namespace(namespace or app_name)

    deployments = frappe.get_all(
        "CLI-Deployment",
        filters={"cli_namespace": target_namespace, "status": "Deployed"},
        fields=["name"],
    )
    for dep in deployments:
        frappe.db.set_value("CLI-Deployment", dep.name, "status", "Stopped")

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "owner": user,
        "user": user,
        "action": "down",
        "target_namespace": target_namespace,
        "status": "Success",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"Application '{app_name}' torn down in namespace {target_namespace}",
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {"status": "success", "message": f"Teardown recorded for {target_namespace}"}

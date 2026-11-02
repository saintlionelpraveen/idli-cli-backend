import re
import frappe
from frappe import _
from frappe.utils import now_datetime
from idli_cli.api.auth import get_token_from_request
from idli_cli.services.teleport import TeleportM2MService


def sanitize_k8s_namespace(raw: str) -> str:
    """
    Sanitizes any raw string into a valid Kubernetes RFC 1123 DNS label:
    lowercase alphanumeric and hyphens, no underscores, no dots, starting and ending with alphanumeric.
    Preserves dynamic namespaces (e.g. whatomate-vendor) without hardcoding idlistack- prefix.
    """
    if not raw:
        return "default"
    s = str(raw).lower()
    s = s.replace("_", "-").replace(".", "-").replace(" ", "-")
    s = re.sub(r"[^a-z0-9-]", "", s).strip("-")
    if not s:
        return "default"
    return s[:63].rstrip('-')


def authenticate_cli_request(token=None):
    """
    Validates session token and returns the authenticated Frappe user.
    """
    session_token = get_token_from_request(token)
    if not session_token:
        frappe.throw(_("Authentication required. Please run 'idlistack login'."), frappe.AuthenticationError)

    sessions = frappe.get_all(
        "CLI-User Session",
        filters={"session_token": session_token, "status": "Active"},
        fields=["name", "user", "expires_at"]
    )
    if not sessions:
        frappe.throw(_("Invalid or expired session. Please run 'idlistack login' again."), frappe.AuthenticationError)

    session = sessions[0]
    if now_datetime() > session.expires_at:
        frappe.db.set_value("CLI-User Session", session.name, "status", "Expired")
        frappe.db.commit()
        frappe.throw(_("Session has expired. Please run 'idlistack login'."), frappe.AuthenticationError)

    # Update last active timestamp
    frappe.db.set_value("CLI-User Session", session.name, "last_active", now_datetime())
    frappe.db.commit()

    return session.user


@frappe.whitelist(allow_guest=True)
def request_kubeconfig(app_name, namespace=None, cluster=None, token=None):
    """
    Validates user session and namespace authorization, then requests
    an ephemeral, namespace-restricted kubeconfig via Teleport Machine-to-Machine.
    """
    user = authenticate_cli_request(token)
    
    target_namespace = sanitize_k8s_namespace(namespace or app_name)
    clean_app = target_namespace.replace("idlistack-", "", 1)


    # 1. Enforce Namespace-Level Authorization (NS level access)
    ns_exists = frappe.db.exists("CLI-Namespace", {"namespace_name": target_namespace})
    if ns_exists:
        ns_doc = frappe.get_doc("CLI-Namespace", target_namespace)
        is_sys_admin = "System Manager" in frappe.get_roles(user)
        has_deployments = frappe.db.count("CLI-Deployment", {"cli_namespace": target_namespace, "status": "Deployed"}) > 0

        if ns_doc.owner_user in ["Administrator", None, ""] and not is_sys_admin:
            # Adopt/bind Administrator-seeded or unassigned namespace to the active developer
            ns_doc.owner_user = user
            ns_doc.save(ignore_permissions=True)
            frappe.db.commit()
        elif ns_doc.owner_user != user and not is_sys_admin:
            if not has_deployments:
                # If namespace is empty and has no running deployments, adopt for current active developer
                ns_doc.owner_user = user
                ns_doc.save(ignore_permissions=True)
                frappe.db.commit()
            else:
                # Check if user has their personal tenant namespace to fall back to
                user_slug = user.split("@")[0].lower().replace(".", "-").replace("_", "-")
                personal_ns = f"idlistack-{user_slug}"
                if frappe.db.exists("CLI-Namespace", {"namespace_name": personal_ns, "owner_user": user}):
                    target_namespace = personal_ns
                else:
                    frappe.get_doc({
                        "doctype": "CLI-Audit Log",
                        "user": user,
                        "action": "get-kubeconfig",
                        "target_namespace": target_namespace,
                        "status": "Denied",
                        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
                        "timestamp": now_datetime(),
                        "details": f"Denied unauthorized access attempt to namespace {target_namespace}"
                    }).insert(ignore_permissions=True)
                    frappe.db.commit()
                    frappe.throw(
                        _("Access Denied: You do not have permissions for namespace '{0}'.").format(target_namespace),
                        frappe.PermissionError
                    )
    else:
        # Provision namespace record for the user
        service = TeleportM2MService()
        cluster_info = service.get_cluster_info(cluster)
        ns_doc = frappe.get_doc({
            "doctype": "CLI-Namespace",
            "namespace_name": target_namespace,
            "cluster": cluster_info.get("name") or cluster_info.get("cluster_name"),
            "owner_user": user,
            "status": "Active"
        })
        ns_doc.insert(ignore_permissions=True)
        frappe.db.commit()

    # 2. Invoke Teleport M2M Service for Ephemeral Scoped Kubeconfig
    teleport_svc = TeleportM2MService()
    result = teleport_svc.generate_scoped_kubeconfig(user, target_namespace, cluster)

    # 3. Log to Audit Log
    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "user": user,
        "action": "get-kubeconfig",
        "target_namespace": target_namespace,
        "status": "Success",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"Issued scoped ephemeral kubeconfig for app '{app_name}' (TTL: {result.get('expires_in_seconds', 1800)}s)"
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {
        "status": "success",
        "kubeconfig": result["kubeconfig"],
        "namespace": target_namespace,
        "expires_in_seconds": result.get("expires_in_seconds", 1800)
    }


@frappe.whitelist(allow_guest=True)
def record_deployment(app_name, namespace, image_tag, helm_release_name, status, access_url=None, rollout_log=None, token=None):
    """
    Records deployment status and metadata in Frappe for tracking and auditing.
    """
    user = authenticate_cli_request(token)
    target_namespace = sanitize_k8s_namespace(namespace or app_name)
    clean_app = app_name or target_namespace.replace("idlistack-", "", 1)

    if not frappe.db.exists("CLI-Namespace", target_namespace):
        service = TeleportM2MService()
        cluster_info = service.get_cluster_info()
        frappe.get_doc({
            "doctype": "CLI-Namespace",
            "owner": user,
            "namespace_name": target_namespace,
            "cluster": cluster_info.get("name") or cluster_info.get("cluster_name"),
            "owner_user": user,
            "status": "Active"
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
        "rollout_log": (rollout_log or "")[:65000]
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
        "details": f"Application '{clean_app}' status: {status} at URL {access_url or 'N/A'}"
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {
        "status": "success",
        "deployment_id": dep_doc.name
    }


@frappe.whitelist(allow_guest=True)
def record_teardown(app_name, namespace=None, token=None):
    """
    Records teardown of application deployment and updates active deployments to Stopped.
    """
    user = authenticate_cli_request(token)
    target_namespace = sanitize_k8s_namespace(namespace or app_name)
    
    # Update active deployments to Stopped
    deployments = frappe.get_all(
        "CLI-Deployment",
        filters={"cli_namespace": target_namespace, "status": "Deployed"},
        fields=["name"]
    )
    for dep in deployments:
        frappe.db.set_value("CLI-Deployment", dep.name, "status", "Stopped")

    frappe.get_doc({
        "doctype": "CLI-Audit Log",
        "owner": user,
        "user": user,
        "action": "teardown",
        "target_namespace": target_namespace,
        "status": "Success",
        "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
        "timestamp": now_datetime(),
        "details": f"Application '{app_name}' torn down in namespace {target_namespace}"
    }).insert(ignore_permissions=True)
    frappe.db.commit()

    return {"status": "success", "message": f"Teardown recorded for {target_namespace}"}

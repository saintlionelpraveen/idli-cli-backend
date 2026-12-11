import json
import os
import frappe
from frappe.sessions import get_csrf_token


def _is_truthy(val) -> bool:
    return str(val or "").strip().lower() in ("1", "true", "yes")


def get_context(context):
    context.no_cache = 1
    context.title = "IdliStack — Cloud Deployments & Workspace Console"
    context.show_sidebar = False
    context.no_header = True
    context.no_breadcrumbs = True

    force_login = _is_truthy(frappe.form_dict.get("login"))
    if force_login and getattr(frappe.session, "user", "Guest") != "Guest":
        try:
            frappe.local.login_manager.logout()
            frappe.db.commit()
        except Exception:
            pass

    bundle_js = os.path.join(
        frappe.get_app_path("idli_cli"), "public", "console", "console.js"
    )
    asset_version = "dev"
    try:
        if os.path.exists(bundle_js):
            asset_version = str(int(os.path.getmtime(bundle_js)))
    except Exception:
        pass

    current_user = getattr(frappe.session, "user", "Guest")
    context.asset_version = asset_version
    context.boot_json = json.dumps({
        "csrfToken": get_csrf_token() or "",
        "basePath": "/console",
        "siteOrigin": frappe.utils.get_url(),
        "cloudUrl": frappe.conf.get("idlistack_cloud_url") or "https://16.179.218.223.sslip.io",
        "frappeUser": "" if force_login or current_user == "Guest" else current_user,
        "forceLogin": force_login,
    })

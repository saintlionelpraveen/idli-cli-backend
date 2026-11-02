import frappe

def get_context(context):
    context.no_cache = 1
    context.title = "IdliStack — Developer Login & Access Portal"
    context.show_sidebar = False
    context.no_header = True
    context.no_breadcrumbs = True
    context.current_user = frappe.session.user if frappe.session.user != "Guest" else ""

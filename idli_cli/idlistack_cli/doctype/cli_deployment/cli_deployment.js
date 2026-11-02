// Copyright (c) 2026, IdliStack and contributors
// For license information, please see license.txt

frappe.ui.form.on('CLI-Deployment', {
    refresh: function(frm) {
        if (frm.is_new()) return;

        // Visual status indicator
        if (frm.doc.status === 'Deployed' || frm.doc.status === 'Running') {
            frm.page.set_indicator(__('Running'), 'green');
        } else if (frm.doc.status === 'Stopped') {
            frm.page.set_indicator(__('Stopped'), 'red');
        } else if (frm.doc.status === 'Deploying' || frm.doc.status === 'Restarting' || frm.doc.status === 'Scaling') {
            frm.page.set_indicator(frm.doc.status, 'orange');
        } else if (frm.doc.status === 'Failed') {
            frm.page.set_indicator(__('Failed'), 'red');
        } else {
            frm.page.set_indicator(frm.doc.status || __('Pending'), 'gray');
        }

        // Check if user is System Manager or Administrator
        const is_admin = frappe.user.has_role('System Manager') || frappe.user.has_role('Administrator');

        if (is_admin) {
            // 1. Live Status Sync
            frm.add_custom_button(__('Sync Live Status'), function() {
                frappe.show_alert({ message: __('Querying cluster status...'), indicator: 'blue' });
                frm.call('refresh_status').then(r => {
                    frm.reload_doc();
                    frappe.show_alert({ message: __('Live status refreshed.'), indicator: 'green' });
                });
            }, __('Manage'));

            // 2. Scale Replicas
            frm.add_custom_button(__('Scale Replicas'), function() {
                frappe.prompt([
                    {
                        fieldname: 'replicas',
                        fieldtype: 'Int',
                        label: __('Target Replicas (0 to 50)'),
                        default: frm.doc.replicas !== undefined ? frm.doc.replicas : 1,
                        reqd: 1
                    }
                ], function(values) {
                    frappe.dom.freeze(__('Scaling deployment to ') + values.replicas + __(' replicas...'));
                    frm.call('scale', { replicas: values.replicas })
                        .then(r => {
                            frappe.dom.unfreeze();
                            frm.reload_doc();
                            frappe.msgprint({
                                title: __('Deployment Scaled'),
                                indicator: 'green',
                                message: r.message.message || __('Scaled successfully.')
                            });
                        })
                        .fail(() => frappe.dom.unfreeze());
                }, __('Scale Deployment: ') + frm.doc.app_name, __('Apply Scale'));
            }, __('Manage'));

            // 3. Restart Service
            frm.add_custom_button(__('Restart (Rolling)'), function() {
                frappe.confirm(
                    __('Perform a zero-downtime rolling restart for <b>{0}</b>?', [frm.doc.app_name]),
                    function() {
                        frappe.dom.freeze(__('Initiating rolling restart...'));
                        frm.call('restart')
                            .then(r => {
                                frappe.dom.unfreeze();
                                frm.reload_doc();
                                frappe.msgprint({
                                    title: __('Restart Triggered'),
                                    indicator: 'green',
                                    message: r.message.message
                                });
                            })
                            .fail(() => frappe.dom.unfreeze());
                    }
                );
            }, __('Manage'));

            // 4. View Container Logs
            frm.add_custom_button(__('View Pod Logs'), function() {
                frappe.dom.freeze(__('Fetching live container logs...'));
                frm.call('get_logs', { lines: 150 })
                    .then(r => {
                        frappe.dom.unfreeze();
                        const logs = (r.message && r.message.logs) || __('No logs available.');
                        const d = new frappe.ui.Dialog({
                            title: __('Logs: ') + frm.doc.app_name,
                            fields: [
                                {
                                    fieldname: 'log_content',
                                    fieldtype: 'HTML',
                                    options: `<pre style="background: #1e1e1e; color: #d4d4d4; padding: 12px; border-radius: 6px; font-size: 12px; max-height: 480px; overflow-y: auto; white-space: pre-wrap; font-family: monospace;">${frappe.utils.escape_html(logs)}</pre>`
                                }
                            ],
                            primary_action_label: __('Close'),
                            primary_action: function() {
                                d.hide();
                            }
                        });
                        d.show();
                    })
                    .fail(() => frappe.dom.unfreeze());
            }, __('Manage'));

            // 5. Start / Stop Service Action Buttons
            if (frm.doc.status === 'Stopped' || frm.doc.replicas === 0) {
                frm.add_custom_button(__('Start Service'), function() {
                    frappe.dom.freeze(__('Starting service...'));
                    frm.call('start')
                        .then(r => {
                            frappe.dom.unfreeze();
                            frm.reload_doc();
                            frappe.show_alert({ message: r.message.message, indicator: 'green' });
                        })
                        .fail(() => frappe.dom.unfreeze());
                }).addClass('btn-success');
            } else {
                frm.add_custom_button(__('Stop Service'), function() {
                    frappe.confirm(
                        __('Are you sure you want to STOP <b>{0}</b>? Replicas will be scaled to 0.', [frm.doc.app_name]),
                        function() {
                            frappe.dom.freeze(__('Stopping service...'));
                            frm.call('stop')
                                .then(r => {
                                    frappe.dom.unfreeze();
                                    frm.reload_doc();
                                    frappe.show_alert({ message: r.message.message, indicator: 'red' });
                                })
                                .fail(() => frappe.dom.unfreeze());
                        }
                    );
                }).addClass('btn-danger');
            }
        }
    }
});

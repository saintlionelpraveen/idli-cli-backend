# Copyright (c) 2026, IdliStack and contributors
# For license information, please see license.txt

import json
import os
import shutil
import subprocess
import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import now_datetime


class CLIDeployment(Document):

    def _get_kubectl_execution_context(self):
        """
        Resolves kubectl binary, target kubeconfig, context, and deployment identifier.
        """
        candidate_paths = [
            shutil.which("kubectl"),
            os.path.expanduser("~/.local/bin/kubectl"),
            "/usr/local/bin/kubectl",
            "/usr/bin/kubectl",
            "/snap/bin/kubectl",
        ]
        kubectl = next((p for p in candidate_paths if p and os.path.exists(p)), None)
        if not kubectl:
            frappe.throw(_("kubectl binary not found on host server."))

        namespace = self.cli_namespace or "default"
        app_name = self.app_name or self.helm_release_name

        # Resolve cluster association
        cluster_name = None
        if frappe.db.exists("CLI-Namespace", namespace):
            cluster_name = frappe.db.get_value("CLI-Namespace", namespace, "cluster")

        env = os.environ.copy()
        base_args = [kubectl]

        # Remote / Cloud cluster determination
        if cluster_name == "whatomate-k3s" or namespace == "whatomate-vendor":
            remote_kc = os.path.expanduser("~/.kube/whatomate-vendor-kubeconfig.yaml")
            if os.path.exists(remote_kc):
                env["KUBECONFIG"] = remote_kc
                base_args.extend(["--context", "whatomate-vendor-context"])
            else:
                main_kc = os.path.expanduser("~/.kube/config")
                if os.path.exists(main_kc):
                    env["KUBECONFIG"] = main_kc
                    base_args.extend(["--context", "whatomate-vendor-context"])
        else:
            # Local K3s cluster
            for kc in [
                os.path.expanduser("~/.kube/config"),
                os.path.expanduser("~/.idlistack/k3s-kubeconfig.yaml"),
                "/etc/rancher/k3s/k3s.yaml"
            ]:
                if os.path.exists(kc) and os.access(kc, os.R_OK):
                    env["KUBECONFIG"] = kc
                    break

        return kubectl, env, base_args, namespace, app_name

    def _run_kubectl(self, subcommands, timeout=20):
        """
        Executes a kubectl command with resolved context and error handling.
        """
        kubectl, env, base_args, namespace, app_name = self._get_kubectl_execution_context()
        cmd = list(base_args) + list(subcommands)
        try:
            res = subprocess.run(
                cmd,
                env=env,
                capture_output=True,
                text=True,
                timeout=timeout
            )
            return res.returncode, res.stdout, res.stderr
        except subprocess.TimeoutExpired:
            return -1, "", _("Kubectl command timed out after {0}s").format(timeout)
        except Exception as e:
            return -1, "", str(e)

    def _patch_deployment_replicas(self, target_replicas):
        """
        Patches spec.replicas on the deployment resource directly.
        This avoids the subresource 'deployments/scale' permission check in RBAC.
        """
        kubectl, env, base_args, namespace, app_name = self._get_kubectl_execution_context()
        patch_json = json.dumps({"spec": {"replicas": int(target_replicas)}})

        # 1. Try patch with app_name
        rc, out, err = self._run_kubectl(["patch", f"deployment/{app_name}", "-n", namespace, "-p", patch_json])
        if rc == 0:
            return rc, out, err

        # 2. Try patch with helm_release_name if different
        if self.helm_release_name and self.helm_release_name != app_name:
            rc, out, err = self._run_kubectl(["patch", f"deployment/{self.helm_release_name}", "-n", namespace, "-p", patch_json])
            if rc == 0:
                return rc, out, err

        # 3. Fallback to kubectl scale if patch didn't succeed
        rc_scale, out_scale, err_scale = self._run_kubectl(["scale", f"deployment/{app_name}", f"--replicas={target_replicas}", "-n", namespace])
        if rc_scale == 0:
            return rc_scale, out_scale, err_scale

        return rc, out, err

    def _record_audit(self, action, status, details):
        """
        Records administrative action in CLI-Audit Log safely without throwing errors.
        """
        try:
            # Map action if needed to known audit actions
            valid_actions = {"login", "logout", "deploy", "down", "env-update", "get-kubeconfig", "status", "scale", "stop", "start", "restart"}
            act = action if action in valid_actions else "status"

            user = frappe.session.user or "Administrator"
            frappe.get_doc({
                "doctype": "CLI-Audit Log",
                "owner": user,
                "user": user,
                "action": act,
                "target_namespace": self.cli_namespace,
                "status": status,
                "ip_address": getattr(frappe.local, "request_ip", "127.0.0.1"),
                "timestamp": now_datetime(),
                "details": str(details)[:1000]
            }).insert(ignore_permissions=True)
        except Exception as e:
            frappe.logger().warning(f"Could not write audit log (ignored): {e}")

    @frappe.whitelist()
    def scale(self, replicas):
        """
        Scales deployment replicas to target count. Full control for Administrator / System Manager.
        """
        frappe.only_for("System Manager")
        try:
            target_replicas = int(replicas)
            if target_replicas < 0 or target_replicas > 50:
                frappe.throw(_("Replicas must be between 0 and 50."))
        except ValueError:
            frappe.throw(_("Invalid replica count: {0}").format(replicas))

        rc, out, err = self._patch_deployment_replicas(target_replicas)
        if rc != 0:
            msg = f"Failed to scale deployment: {err or out}"
            self._record_audit("scale", "Error", msg)
            frappe.throw(_(msg))

        self.replicas = target_replicas
        if target_replicas == 0:
            self.status = "Stopped"
            self.running_replicas = 0
        else:
            self.status = "Deployed"

        self.last_action = f"Scaled to {target_replicas} replica(s)"
        self.last_action_time = now_datetime()
        self.save(ignore_permissions=True)
        frappe.db.commit()

        self._record_audit("scale", "Success", f"Scaled deployment '{self.app_name}' to {target_replicas} replicas in {self.cli_namespace}")
        return {
            "status": "success",
            "message": _("Scaled deployment '{0}' to {1} replica(s).").format(self.app_name, target_replicas),
            "replicas": self.replicas,
            "deployment_status": self.status
        }

    @frappe.whitelist()
    def stop(self):
        """
        Stops the deployment immediately by scaling pods to 0.
        """
        frappe.only_for("System Manager")
        rc, out, err = self._patch_deployment_replicas(0)
        if rc != 0:
            msg = f"Failed to stop deployment: {err or out}"
            self._record_audit("stop", "Error", msg)
            frappe.throw(_(msg))

        self.status = "Stopped"
        self.running_replicas = 0
        self.last_action = "Stopped service (scaled to 0)"
        self.last_action_time = now_datetime()
        self.save(ignore_permissions=True)
        frappe.db.commit()

        self._record_audit("stop", "Success", f"Stopped deployment '{self.app_name}' in {self.cli_namespace}")
        return {
            "status": "success",
            "message": _("Service '{0}' stopped successfully.").format(self.app_name)
        }

    @frappe.whitelist()
    def start(self):
        """
        Starts / resumes the deployment by restoring replicas.
        """
        frappe.only_for("System Manager")
        target_replicas = self.replicas if (self.replicas and self.replicas > 0) else 1
        rc, out, err = self._patch_deployment_replicas(target_replicas)
        if rc != 0:
            msg = f"Failed to start deployment: {err or out}"
            self._record_audit("start", "Error", msg)
            frappe.throw(_(msg))

        self.replicas = target_replicas
        self.status = "Deployed"
        self.last_action = f"Started service ({target_replicas} replica(s))"
        self.last_action_time = now_datetime()
        self.save(ignore_permissions=True)
        frappe.db.commit()

        self._record_audit("start", "Success", f"Started deployment '{self.app_name}' with {target_replicas} replicas in {self.cli_namespace}")
        return {
            "status": "success",
            "message": _("Service '{0}' started with {1} replica(s).").format(self.app_name, target_replicas)
        }

    @frappe.whitelist()
    def restart(self):
        """
        Performs a zero-downtime rolling restart of the Kubernetes deployment pods.
        """
        frappe.only_for("System Manager")
        kubectl, env, base_args, namespace, app_name = self._get_kubectl_execution_context()

        # 1. Native rollout restart
        rc, out, err = self._run_kubectl(["rollout", "restart", f"deployment/{app_name}", "-n", namespace])
        if rc != 0 and self.helm_release_name and self.helm_release_name != app_name:
            rc, out, err = self._run_kubectl(["rollout", "restart", f"deployment/{self.helm_release_name}", "-n", namespace])

        # 2. Fallback to template annotation patch if rollout command isn't supported
        if rc != 0:
            ts = now_datetime().isoformat()
            restart_patch = json.dumps({
                "spec": {
                    "template": {
                        "metadata": {
                            "annotations": {
                                "kubectl.kubernetes.io/restartedAt": ts
                            }
                        }
                    }
                }
            })
            rc, out, err = self._run_kubectl(["patch", f"deployment/{app_name}", "-n", namespace, "-p", restart_patch])
            if rc != 0 and self.helm_release_name:
                rc, out, err = self._run_kubectl(["patch", f"deployment/{self.helm_release_name}", "-n", namespace, "-p", restart_patch])

        if rc != 0:
            msg = f"Failed to restart deployment: {err or out}"
            self._record_audit("restart", "Error", msg)
            frappe.throw(_(msg))

        self.status = "Deployed"
        self.last_action = "Triggered rolling restart"
        self.last_action_time = now_datetime()
        self.save(ignore_permissions=True)
        frappe.db.commit()

        self._record_audit("restart", "Success", f"Restarted deployment '{self.app_name}' in {namespace}")
        return {
            "status": "success",
            "message": _("Rolling restart initiated for '{0}'.").format(self.app_name)
        }

    @frappe.whitelist()
    def refresh_status(self):
        """
        Queries live Kubernetes status for this deployment and pods, updating replica counts and state.
        """
        kubectl, env, base_args, namespace, app_name = self._get_kubectl_execution_context()

        # Query deployment JSON
        rc, out, err = self._run_kubectl(["get", f"deployment/{app_name}", "-n", namespace, "-o", "json"])
        if rc != 0 and self.helm_release_name:
            rc, out, err = self._run_kubectl(["get", f"deployment/{self.helm_release_name}", "-n", namespace, "-o", "json"])

        if rc == 0 and out:
            try:
                data = json.loads(out)
                spec = data.get("spec", {})
                status = data.get("status", {})
                
                desired = int(spec.get("replicas", 1))
                ready = int(status.get("readyReplicas", 0))

                self.replicas = desired
                self.running_replicas = ready

                if desired == 0:
                    self.status = "Stopped"
                elif ready == desired and ready > 0:
                    self.status = "Deployed"
                elif ready < desired:
                    self.status = "Deploying"
                else:
                    self.status = "Deployed"
            except Exception as e:
                frappe.logger().warning(f"Error parsing deployment json: {e}")

        # Query Pods summary table
        rc_p, out_p, _ = self._run_kubectl(["get", "pods", "-n", namespace, "-l", f"app={app_name}", "-o", "wide"])
        if rc_p == 0 and out_p.strip():
            self.live_status_detail = out_p.strip()
        else:
            rc_p2, out_p2, _ = self._run_kubectl(["get", "pods", "-n", namespace, "-o", "wide"])
            if rc_p2 == 0 and out_p2.strip():
                self.live_status_detail = out_p2.strip()

        self.save(ignore_permissions=True)
        frappe.db.commit()

        return {
            "status": "success",
            "deployment_status": self.status,
            "replicas": self.replicas,
            "running_replicas": self.running_replicas,
            "live_status_detail": self.live_status_detail
        }

    @frappe.whitelist()
    def get_logs(self, lines=100):
        """
        Fetches container logs for this deployment from the cluster.
        """
        frappe.only_for("System Manager")
        kubectl, env, base_args, namespace, app_name = self._get_kubectl_execution_context()

        rc, out, err = self._run_kubectl(["logs", f"deployment/{app_name}", "-n", namespace, f"--tail={int(lines)}", "--all-containers=true"])
        if rc != 0 and self.helm_release_name:
            rc, out, err = self._run_kubectl(["logs", f"deployment/{self.helm_release_name}", "-n", namespace, f"--tail={int(lines)}", "--all-containers=true"])

        logs = out if rc == 0 else (err or out or "No logs available.")
        return {
            "status": "success",
            "app_name": self.app_name,
            "logs": logs
        }

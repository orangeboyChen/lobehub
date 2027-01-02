# RC managed computers (experimental, off by default)

Personal RC computers use the native device pickers without a LobeHub Cloud subscription.
The administrator sets profiles and the per-user device limit (`maxDevices`). Kubernetes quotas
and available cluster capacity also apply. The separate cloud sandbox has its own availability.

Use an isolated test installation first. Do not set `LOBE_RC_CONFIG` until the following prerequisites hold.
Each new computer requires a personal agent. Creation registers and binds a fresh device in one
database transaction. The agent and chat pickers use the current agent; Devices asks the owner to
choose one. Creating another machine for an agent with an active device selection fails instead of
replacing that selection. Each machine has its own Workspace, bootstrap Secret, home and Docker volume.

## RC device details

In the patched web interface, **Manage computer** loads resize profiles from the owned Workspace,
not the cached device-list hardware. Suspend and wait for confirmed suspension first. Only profiles
with the same requested home-volume size are offered; Docker storage is unchanged. If no matching
profile exists, the administrator must add a compatible CPU/RAM profile before retrying.
The original owner and active-work checks still run at mutation time.

The RC **Connect** tab reports Gateway presence and opens the existing authorized Terminal tab
(which requests wake if needed). The integration does not implement the proprietary Cloud Data
Plane or desktop streaming API. The owner-only `device.rcConnectionInfo` query reports native
RC SSH, E2B (envd), and OpenSandbox (execd) configuration status, based on the Workspace
spec/current controller generation. It returns no keys, token values, Secret names or
connection endpoints. Even a reconciled Workspace is labelled **configured, connectivity
unverified** rather than reachable. The optional native RC Data Plane is distinct from the
LobeHub device Gateway. It needs its own operator-configured RC Gateway, SPIFFE/SPIRE
identity and mTLS setup, client authentication, and endpoint health checks; SSH also
requires separate authorized keys. No access is enabled or exposed by this patch.
See the pinned [RC v0.67.1 Data Plane guide](https://github.com/nekomeowww/rc/blob/v0.67.1/docs/content/en/guide/connect/data-plane.md). An official packaged client that calls Cloud-only procedures
must use the patched web interface or be adapted separately.

Hardware and monitoring report the configured home-volume request in GiB, with Docker's
separate request in the management dialog. A local-path provisioner may expose the host
filesystem size to the guest and may not enforce this request as a quota; RC disk utilization
is therefore not shown until a trustworthy volume-specific measurement is available. Ordinary
device metrics are unchanged.

## Assignment and active work

The personal target selector and agent model prevent a second active binding to an occupied RC
computer. Cloning a personal agent drops its RC target. Use **Manage computer → Unbind**, then
the native **Bind Agent** picker to reuse the machine. Reassignment preserves files and guest login
state. This routing safeguard does not isolate mutually untrusted agents under one account. Use
separate accounts for separate principals. Workspace sharing is outside this provider.

Suspension stops guest processes. Save work first. The dialog polls native Device Activity and the
server rechecks running topics for the device under a registration lock before suspend, resize, unbind
and destroy. It refuses an active run or a failed activity lookup. Finish or explicitly stop runs
before retrying. There is no force bypass. The check is a snapshot: a new dispatch may start after
the check, and independent guest processes are outside topic tracking. A later request can wake a
suspended guest. Destruction also requires unbinding and typing the device ID.

## Server prerequisites

- RC v0.67.1 Workspace CRD and controller, an isolated VM runtime, a storage class that retains data
  on suspension, and an image compatible with RC that includes the matching LobeHub CLI in PATH.
  The image must support `lh connect --managed` as a supervised service with /home/agent as its cwd.
  Pin an audited image by digest. Do not bake credentials into it.
- Configure the native Device Gateway (including DEVICE_GATEWAY_URL and DEVICE_GATEWAY_SERVICE_TOKEN)
  and its managed-device JWT verifier separately. The runner must reach the LobeHub managed token
  endpoint and the gateway through trusted HTTPS. Verify token renewal and reconnection on your gateway.
- Dedicated namespace, stable per installation. Use a dedicated service account, a short-lived projected
  API token and cluster CA mounted read-only at `/var/run/lobe-rc/{token,ca.crt}` in the server.
  Requests use https://kubernetes.default.svc. The namespace Role needs only get/create/patch/delete
  on `workspaces` in `workspaces.rc.ayaka.io` and create on core secrets. No Pod exec or Secret read/list.
  Limit access to this namespace to the provisioner and RC controllers. Use admission rules to allow
  only the approved images, runtime, Secret types and storage classes, disallow privileged host access
  and service account tokens, set quota and restrict guest networking. The guest has no provisioner
  credential. Users with guest access control that device's bootstrap identity.
- Configure identical server replicas. Never repoint the namespace or cluster for existing registrations.
  Keep account allowlisting in place until the user's computers have been removed. The CLI secret is
  unique per device and referenced only by the managed service. Keep API audit logging at metadata level
  for Secret operations and use encryption at rest.

## Configuration

Set the JSON below as the server-only environment variable `LOBE_RC_CONFIG`. These values are
deliberately non-routable examples. Replace every endpoint, image and class before testing.
Only profiles and Docker disk size are returned by the UI query. CPU, RAM and home storage are
picked together. The Docker cache size is a deployment policy. Per-owner quota counts suspended
and failed registrations too.

```json
{
  "dockerGiB": 12,
  "idleTimeoutSeconds": 0,
  "gateway": "https://gateway.example.invalid",
  "image": "registry.example.invalid/rc-runner@sha256:0000000000000000000000000000000000000000000000000000000000000000",
  "maxDevices": 2,
  "namespace": "rc-isolated",
  "runtimeClass": "example-vm",
  "server": "https://server.example.invalid",
  "storageClass": "example-persistent",
  "users": [
    "example-personal-user-id"
  ],
  "profiles": {
    "small": {
      "cpuCores": 1,
      "memoryGiB": 2,
      "storageGiB": 20
    },
    "medium": {
      "cpuCores": 2,
      "memoryGiB": 4,
      "storageGiB": 20
    },
    "large": {
      "cpuCores": 4,
      "memoryGiB": 8,
      "storageGiB": 40
    }
  }
}
```

## Optional idle suspension (experimental)

Leave `idleTimeoutSeconds` absent or set it to **0** for manual control. The provider then omits
both `spec.idleTimeout` and the activity hook and keeps the original CLI startup command.
To try automatic suspension in an isolated namespace, set the server's `LOBE_RC_CONFIG.idleTimeoutSeconds`
to an integer between **600 and 604800**. For example, 1800 requests 30 minutes. Enable this only
with an audited, digest-pinned Linux runner. Changing configuration affects **new Workspaces only**.
Resetting the option to zero does not remove a timeout from existing guests. To roll back on those,
have the administrator remove the CR's idleTimeout using normal change control, keeping the reporter
until automatic suspension has been disabled.

RC v0.67.1 represents the duration as a string (e.g. `1800s`). A resident service and a Gateway
connection do not hold the VM awake. The provider sets one service-only environment variable,
`LOBEHUB_DEVICE_ACTIVITY_COMMAND`, to the JSON argv `["/opt/rc/bin/rc-kube","process","touch"]`.
The controller injects the Linux executable. The supervisor passes its local Unix endpoint in
`RC_KUBE_SOCKET`. The guest must never receive a cluster token for this. Activity runs on work start
and every 30 seconds during CLI-observed work, not on a periodic always-on keepalive. The command can
time out after 60 seconds with retries after 10 seconds. The 10-minute floor leaves room for retries.

The reference is the RC v0.67.1 Linux runner Dockerfile, its pinned @lobehub/cli 0.1.136 install
script and the matching CLI release source. At each boot or resume the resident service checks the
actual Unix socket, verifies the exact CLI version at /usr/local/bin/lh and requires the injected
rc-kube to successfully report activity to that socket before starting the managed connection.
Missing or incompatible components keep that guest offline. Check the service logs if this happens.
Other CLI builds need their own compatibility check before opting in. Never override the command with
a shell string or synthesize RC_KUBE_SOCKET in the manifest.

**Automatic suspension can interrupt work.** RC makes the idle decision outside the manual
LobeHub action and its running-topic check. A detached job, a process outside CLI tracking or
repeated missed touches can outlive the deadline. Keep manual mode for such work. The initial touch
checks startup, not continuing delivery. Use RC status and CLI diagnostic logs to check activity.

Offline verification covers the CRD shape, CLI parser and activity reporter, a fake control plane,
and a preflight with a temporary Unix socket and mock executables. It does not certify a deployed
image, controller, runtime, gateway or storage backend.

## Acceptance in a disposable namespace

1. Check disabled and unauthorized accounts, and reject workspace or API-key management calls.
   With two allowed users, verify one cannot list, wake, resize, suspend, destroy or authenticate
   as the other's device. Keep cluster access out of the browser.
2. Open the personal agent environment picker, choose a profile and confirm creation and binding.
   Attempt a second agent binding in two browser tabs. Verify the second write fails. Confirm a
   duplicate agent has no RC target. Exercise explicit unbind and reassignment. Create another machine
   for another agent. Check the selected IDs and home directories differ, and that the Gateway,
   not just RC readiness, reports each device online. Write distinct markers and build Docker images.
3. With a topic running, check the disabled controls and server refusals, including an already
   open confirmation dialog. Finish the run, save work and explicitly confirm suspension. Guest processes stop; subsequent dispatched work may wake the device.
   Confirm the pod exits and both volumes survive. Wake through the picker and check the markers
   and caches. While suspended, try a same-disk CPU/RAM change. RC must accept the patch.
   Storage is fixed at creation. Node-local volumes require their original node; requested capacity
   is not a hard quota on all provisioners.
4. Unbind the computer. In device details choose Manage, then Destroy and type the full device ID.
   Recheck until deletion completes. Verify Workspace, Secret and both PVCs are gone and check
   the storage class reclaim policy. Deleting a Workspace may permanently erase all data.
5. A timeout during creation leaves a registered handle. Inspect it and destroy before retrying.
   If the controller is unavailable, restore it and retry deletion. Check for orphaned resources
   on account deletion, lost database state or interrupted requests. This patch has no background
   sweeper. Drain all machines before disabling the feature.

CI runs the RC tests against a fake Kubernetes API after the patch series is applied.
No credentials, live control plane or production deployment are required.

## Idle acceptance gate in an isolated test environment

1. Start with a disposable, digest-pinned runner, RC 0.67.1 and a 600-second opt-in. Check the
   effective CR, socket, managed service version, successful initial touch and Gateway registration.
   Break the socket in a fixture and confirm the service refuses to connect.
2. Run a real foreground agent job for more than two deadlines. Confirm ongoing work advances RC
   activity and the computer remains available. Stop the task; close active tunnels and terminals.
3. Leave the CLI connected but idle for the deadline plus reconciliation time. Verify RC suspends it,
   the guest exits and its PVCs remain. Trigger new work through the Device Gateway, verify JWT
   renewal, reconnection and execution, then compare home file hashes and Docker cache hits.
4. Repeat after resume to check the reporter is back. Keep the default manual policy until the above
   checks have passed for the exact installed image and controller.

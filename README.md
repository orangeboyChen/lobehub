# Patched Docker Image

[English](./README.md) | [中文](./README.zh.md)

## What this repository solves

This fork only keeps the GitHub Action needed to build a patched Docker image from upstream LobeHub.

The upstream image needs a small patch set for iOS viewport behavior, input zoom behavior, and other upstream fixes tracked here. This repository intentionally keeps only the minimal files required to build and publish that patched image.

## Active patch set

- Local fixes: `ios-viewport`, `lobehub-skill`
  - `market-connector-routing` keeps tool definitions and execution routes paired when Market and Composio use the same connector identifier.
  - `mcp-legacy-http-hosts` enables legacy negotiation for selected remote Streamable HTTP MCP servers.
- Local features:
  - `bark-push-notification`: fill in the OSS notification slots so a self-hosted deployment writes inbox rows and pushes to iOS through Bark. Configure the device with `BARK_KEY` (and `BARK_SERVER_URL` for a self-hosted relay); how a notification presents itself is decided per scenario in code, not by the deployment:
    - tapping Bark opens the native conversation when both agent and topic IDs are available, otherwise the app home; native approval links take precedence and inbox rows keep their original page links
    - the agent's avatar becomes the notification icon and its name the collapse group, so one agent's pushes stack together
    - a parked human approval arrives as `critical` and keeps ringing, a failed scheduled tick as `timeSensitive`, a fuse-stopped task as `critical`, and a finished generation as `passive`
    - set `BARK_USER_ID` unless the instance really is single-user — without it every account's notifications land on the configured phone
  - `bark-completion-read-grace`: wait four seconds before sending a conversation completion to Bark. Skip the push if the existing client acknowledged the same run; the inbox entry is still created immediately.
  - `rc-managed-computer`: opt-in personal RC Workspaces in the native device picker. Create a computer per agent, select resources, suspend, wake, resize and destroy it. See [configuration and isolation](./RC.md).
  - `native-agent-approval`: eligible single-tool personal runtime approvals open the native app review from Bark. The owner can approve once, reject, or stop; the existing Web controls share the same durable claim. The review link expires after 15 minutes. The existing `KEY_VAULTS_SECRET` must be configured consistently across workers; without it, other approval types and native-link fallback continue opening the conversation.
  - `agent-mail-html`: preserve a composed HTML email report with its plain text alternative when sending a new message from a native Agent Mail mailbox. Existing Markdown rendering and approval behavior are unchanged.
- Upstream PRs:
  - [#16609](https://github.com/lobehub/lobehub/pull/16609): make the connector detail header responsive
  - [#18239](https://github.com/lobehub/lobehub/pull/18239): show agents without sessions in the SPA sidebar
  - [#18449](https://github.com/lobehub/lobehub/pull/18449): use group avatars for supervisor surfaces
  - [#18678](https://github.com/lobehub/lobehub/pull/18678): synchronize desktop topic rows when Gateway runtime terminal events arrive

## Legacy negotiation for remote MCP

If a remote Streamable HTTP MCP server returns an error to `server/discover` and
responds to `initialize`, set `MCP_LEGACY_HTTP_HOSTS=mcp.example.com,tools.example.org` in the
LobeHub server environment and restart the server. The list accepts comma-separated
hostnames, ignoring case and surrounding spaces. Enter each hostname without a
scheme, port, path, or wildcard. List subdomains separately.

The default is an empty list. When LobeHub opens a connection to a listed host,
manifest discovery and tool calls use the legacy handshake. HTTP authentication
and SSRF checks still apply.

## Trigger

GitHub Actions schedules checks at minutes 17, 37 and 57 of each hour and may delay or drop runs. Each check targets only the newest upstream tag and skips existing images. Manual dispatch builds the version you specify.

## Patch repair

Before building, the workflow verifies every patch against the tree the image is
built from — the newest upstream release tag. Validation and the build have to
look at the same tree: a patch rebased onto `upstream/canary` can pass validation
and still fail the build, because the two are different trees. If validation fails and AI repair is enabled, it invokes Codex to repair
only the patch set, revalidates the complete set, and opens a pull request for
review. It never merges the repair automatically. An existing repair PR is
treated as pending human review: later scheduled runs skip AI repair until that
PR is merged or closed, so the workflow does not repeatedly consume AI calls.

Configure these repository settings for the recovery path:

- Actions secret `OPENAI_API_KEY` (required): API key for Codex.
- Actions secret `CODEX_RESPONSES_API_ENDPOINT` (optional): full custom
  Responses API endpoint, for example `https://example.openai.azure.com/openai/v1/responses`.
- Actions secret `CODEX_MODEL` (optional): model passed to Codex. Leave empty
  to use the action default.
- Actions variable `ENABLE_AI_PATCH_REPAIR`: set to `true` to enable repair;
  leave unset or set another value to keep it disabled.

For a failed `patches/pr-*` patch, Codex also checks the matching upstream PR.
When the upstream PR is merged or closed, Codex removes its patch and its
README entry. Otherwise, the repaired patch must retain the intended
functionality, including behavior not yet in `upstream/canary`.

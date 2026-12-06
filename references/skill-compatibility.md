# Live skill compatibility

Use the [Factory routing table](../skills/factory/SKILL.md#live-egaplugin-routing) to select an EGAPlugin skill by stage. The core IDs are stable lookup hints. Query `ega-plugin` with `search_skills(<stage or topic>)` and load useful guidance through `get_skill(<name>)` in the current session. New releases can supply better matches through the same search.

If a pointer returns `NOT_FOUND`, search again by intent. Use a compatible match or the built-in Factory stage and record the stale ID. If the MCP service is unavailable, continue with Factory's built-in rules and report the fallback.

Before using retrieved guidance, check its purpose, host dependencies, nested skills, model choices and side effects against the task. Apply only steps within Factory's authorized boundary and the repository and host approvals. Treat scope, writes, delegation and credential access as decisions owned by those rules. For example, use `to-spec` for a local draft under a plan boundary and `full-send` only for delivery actions the user authorized. Use solo review when delegates are prohibited and label it `same-agent`.

Maintainers can check the core IDs against the live catalog with `factory doctor --check-catalog`. Newly discovered IDs are informational. A missing core ID calls for an intent search during task execution.

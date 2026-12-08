# Report evidence for review

Use CallBench to hand a reviewer evidence from work you performed with your existing tools. Start with the requested behavior and acceptance criteria. For each criterion, state the claim, what you checked, what you observed, and where the reviewer can inspect it. Keep any untested part visible.

## Choose the observation

- **API behavior.** Record the operation, redacted inputs, expected result and observed response field or message. A successful response can support a claim about the response. A claim about stored data calls for a separate read of that data.
- **Unit or integration behavior.** Identify the test by name, its assertion, its outcome, and the relevant runner output. Record mocks or fixture assumptions that affect what the test establishes.
- **A browser workflow.** Link the trace step that observes the claimed result. For visual behavior, include the screenshot, viewport, route and state. For behavior across navigation, include an observation after navigation.
- **Manual observations.** Identify who observed the result and the procedure they used. Label conclusions that still need human judgment.

Use the smallest artifact or location that lets a reviewer assess the claim. Preserve its source, relevant environment and revision when known. Remove credentials and sensitive fixture values before sharing.

## Worked example

A user asks for a saved address to survive reload. A browser trace shows that Save timed out on the first attempt. A second attempt displayed the address, and a screenshot records the page immediately after Save. The browser session ended before reload.

| Behavior or attempt | Observation to report | Where a reviewer can inspect it |
| --- | --- | --- |
| First Save attempt | Timed out waiting for confirmation | Trace step containing the timeout |
| Second Save attempt | Page displayed the submitted address after Save | Screenshot after the retry |
| Address survives reload | Unchecked because the browser session ended before reload | No post-reload observation |

Keep both attempts. If a later run reloads the page and checks the address, link that new observation to the persistence claim. Preserve the original report.

## Prepare the handoff

Record expected and observed values separately, including failures, skips and unavailable evidence. For a rerunnable check, include the target, allowed input edits, setup, credential references and any seed or revision needed to repeat it. An artifact with unknown setup can still be reviewed.

For projects adopting the reporting CLI, the opt-in instruction is:

> When preparing a CallBench handoff, run `callbench explain` before verification so you know which evidence to retain.

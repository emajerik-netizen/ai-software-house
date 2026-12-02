# Screen inventory – {{PRODUCT_NAME}}

Every screen has an ID, a user scenario and its states. A mandatory function without a scenario line is a gap: do not brief implementation for it.

| ID | Screen | Purpose | User scenario (who, what, why) | Mandatory? | States covered | Platform | Status |
|---|---|---|---|---|---|---|---|
| S-01 | Example: Order list | Find and open an order | "A clerk searches for an order by number and opens it." | yes | default, loading, empty, error, no results | web | DRAFT |

## Check list of common screen types (mark N/A with a reason when not needed)
- [ ] Onboarding / first run
- [ ] Sign-in, session expiry, restricted access (no permission)
- [ ] Dashboard or home
- [ ] List, search and filters
- [ ] Detail
- [ ] Forms and validation messages
- [ ] Confirmations (destructive actions)
- [ ] Success result
- [ ] Settings and profile
- [ ] Notifications
- [ ] Help
- [ ] Offline, loading, empty and error states

## States legend
default · hover · focus · active · disabled (with the reason shown) · loading · empty · error · selected · offline · session expired · restricted

## Status legend
DRAFT (not yet a mockup) · MOCKUP (registered preview, not decided) · APPROVED (owner decided in the dashboard) · IMPLEMENTED (handoff exists and the real screen was checked)

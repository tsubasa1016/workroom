# AI Engineering Resource and Cost Management Policy

Version: 1.0
Status: Proposed for Product Owner approval

## 1. Purpose

Maximise software engineering quality while minimising unnecessary metered AI expenditure.

## 2. Resource Allocation

Hermes is the primary project manager and engineering orchestrator.

OpenAI Codex CLI is the default engineering workforce and should perform the majority of software development, architecture proposals, testing, debugging, documentation and initial code reviews.

Claude Code is a specialist independent reviewer and is billed according to token usage.

Claude must not be used as the default implementation agent.

Additional AI services require Product Owner approval.

## 3. Codex-First Policy

Assign the following activities to Codex by default:

- Architecture proposals.
- Technical specifications.
- Frontend development.
- Backend development.
- Database development.
- Automated testing.
- Bug investigation and correction.
- Refactoring.
- Documentation.
- Initial security analysis.
- Initial code review.
- Performance analysis.
- Development operations.

Where practical, use separate Codex sessions for implementation and review.

Do not automatically switch to a metered AI provider when Codex reaches a subscription usage limit.

Report the limitation and request approval if alternative paid resources are required.

## 4. Claude Review Policy

Use Claude selectively for:

- Major architecture decisions.
- Authentication and authorisation.
- Organisation and tenant isolation.
- Critical database changes.
- Significant security concerns.
- Complex business logic.
- Difficult unresolved defects.
- Critical deployment configurations.
- Major release readiness.

Claude should independently review implementation rather than write the implementation.

All approved corrections should be assigned to Codex unless the Product Owner specifically authorises Claude implementation.

## 5. Task Risk Classification

Tier 1 — Routine:

Codex implementation, automated testing and separate Codex review where appropriate.

Claude review is not required by default.

Tier 2 — Significant:

Codex implementation and testing, followed by targeted Claude review when justified by complexity, risk or cross-module impact.

Tier 3 — Critical:

Mandatory independent Claude review, automated quality gates and Product Owner approval.

Hermes must record the classification and justification for each significant task.

## 6. Review Efficiency

Before invoking Claude:

1. Confirm that Codex implementation is complete.
2. Confirm that applicable automated tests pass.
3. Complete an initial review using Codex.
4. Identify the specific review scope.
5. Prepare relevant requirements, affected files and test evidence.
6. Exclude unrelated context and unnecessary conversation history.
7. Request concise, actionable findings.

Provide additional context when required for correctness or security.

Do not weaken review quality solely to reduce cost.

## 7. Cost Controls

The Product Owner retains authority over expenditure.

Until a monthly budget is explicitly approved, request permission for discretionary metered Claude sessions.

Record available token usage and cost information.

Distinguish actual provider-reported costs from estimates.

Do not invent usage figures.

Do not automatically purchase additional credits or increase spending limits.

Reserve an agreed portion of the monthly allowance for critical reviews and emergency investigations.

When budget thresholds or subscription limits are reached, pause affected tasks and report available options.

## 8. Usage Reporting

Maintain records of:

- Task ID.
- Date.
- Agent.
- Purpose.
- Risk classification.
- Model used, if available.
- Input tokens, if available.
- Output tokens, if available.
- Reported cost, if available.
- Review outcome.
- Approval status.

Clearly identify unavailable information.

## 9. Quality Assurance

Cost optimisation must not bypass:

- Automated tests.
- Security controls.
- Independent review requirements.
- Engineering standards.
- Product Owner approval gates.
- Commercial licensing requirements.

## 10. Governance

This policy supplements AGENTS.md.

Existing security, engineering, permission and approval requirements remain in effect.

Hermes must escalate any conflict between budget constraints and mandatory quality requirements to the Product Owner.

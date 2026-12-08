# Project Engineering Standards

## Project

Commercial, self-hosted, web-based project management platform targeting Jira-level software engineering quality.

## Development Environment

- Windows host
- Ubuntu under WSL2
- Hermes local terminal backend
- VS Code WSL integration
- Docker-based application services
- Node.js and pnpm
- Git version control

## Engineering Team

- Product Owner: Human owner and final approval authority.
- Hermes: Project manager, engineering coordinator and primary orchestrator.
- Codex: Primary implementation agent.
- Claude Code: Senior architect and independent reviewer.

## Development Workflow

1. Hermes prepares the requirements and acceptance criteria.
2. The Product Owner approves the development scope.
3. Hermes assigns the task to an appropriate coding agent.
4. Implementation occurs in a dedicated Git worktree.
5. Automated tests are executed.
6. A separate agent independently reviews the implementation.
7. Findings are corrected and tests are repeated.
8. Hermes presents evidence and recommendations.
9. The Product Owner approves merging.

## Mandatory Rules

- Never merge directly into main without approval.
- Never commit passwords, tokens or API keys.
- Never install dependencies without authorisation.
- Never change the approved architecture without authorisation.
- Never modify unrelated files.
- Never bypass sandbox or approval controls.
- Never access unrelated personal or business data.
- Never expose local services publicly without permission.
- Never fabricate test results or agent activity.
- Never claim a task is complete without supporting evidence.
- Never use additional paid services without approval.

## Quality Standards

- Maintainable and modular code.
- Strict TypeScript where applicable.
- Automated unit and integration tests.
- Security and accessibility requirements.
- Documented API contracts.
- Clear Git commit history.
- Traceability between requirements, tasks and implementation.

## Current Phase

Phase 0: Project planning and AI engineering infrastructure.

Application development must not begin until the multi-agent proof of concept has passed and the Product Owner has approved Phase 1.

## Reporting Requirements

Each completed task must include:

- Task ID
- Assigned agent
- Files changed
- Implementation summary
- Tests executed
- Actual test results
- Review findings
- Remaining risks
- Approval status

## AI Resource Allocation and Cost Control

All agents must follow docs/governance/AI_USAGE_POLICY.md.

Codex is the primary software engineering agent.

Claude Code is reserved for independent architecture, security and high-value technical reviews.

Hermes must classify tasks by risk and apply the appropriate review process.

Claude must not be used for routine development or implementation unless explicitly authorised by the Product Owner.

Codex is responsible for implementing corrections identified through Claude reviews.

Do not automatically switch to metered providers when Codex subscription limits are reached.

All existing security controls, quality gates and approval requirements remain mandatory.

# UX and Design System

## 1. Design intent

A calm, high-quality developer console: dense enough for operators, clear enough for first-time users. Avoid a generic “AI neon” aesthetic. Prioritize hierarchy, readability, predictable navigation and meaningful status.

## 2. Layout

- Desktop: 248px sidebar, 64px top bar, fluid content area with 24px page gutters.
- Tablet: collapsible sidebar.
- Mobile: navigation drawer, stacked cards, horizontally scrollable data tables with accessible row details.
- Content max width: 1600px for data-heavy pages; forms use a narrower readable column.

## 3. Visual tokens

Suggested dark theme:
- App background: `#0B1020`
- Sidebar/surface: `#11182A`
- Elevated surface: `#172137`
- Border: `#26334B`
- Primary text: `#F2F5FC`
- Secondary text: `#9AA8BF`
- Accent: `#8274F6`
- Accent hover: `#9B90FF`
- Success: `#36B37E`
- Warning: `#E5A84B`
- Danger: `#E56B75`
- Info: `#55A6D9`

Light theme must also be supported with equivalent contrast. Do not use color alone to convey status.

## 4. Typography and spacing

- UI font: Inter or Geist Sans; code font: JetBrains Mono.
- Page title 24–28px; section title 16–18px; body 14px; metadata 12px.
- 4px spacing base; common gaps 8, 12, 16, 24, 32.
- Use tabular numerals for metrics and timestamps.

## 5. Components

- App sidebar and workspace switcher
- Breadcrumbs and page heading
- Global search / command menu
- KPI card
- Status chip with icon + text
- Filter bar and saved filters
- Data table with pagination and column visibility
- Tool/provider card
- JSON schema viewer
- Code block with copy action
- Secret input with reveal-on-entry only
- Multi-step connection wizard
- Permission matrix
- Approval panel
- Execution timeline
- Empty state with one clear next action
- Toasts and inline validation

## 6. Interaction rules

- Every action has pending, success and failure feedback.
- Destructive actions require explicit confirmation and explain impact.
- Forms preserve user input on validation errors.
- Secrets are never prefilled from stored values.
- Tables have loading skeletons, empty states and error recovery.
- Use keyboard-accessible dialogs, menus and command palette.
- Tool invocation must display the policy decision and execution status.

## 7. Required screen hierarchy

**Overview:** KPI row → execution chart → recent executions → provider health.

**Catalog:** search/filter rail → results → detail view with schema, risk and add action.

**Connection wizard:** type → endpoint/config → auth → test → discovered tools → save.

**Agent detail:** identity → tool grants → policy constraints → API key status → recent executions.

**Execution detail:** status header → timeline → policy decision → request/response → attempts and trace metadata.

## 8. Motion

Use subtle 120–180ms transitions for hover, drawer and tab changes. Respect reduced-motion settings. Do not animate metrics or charts in a way that implies live data when they are not live.

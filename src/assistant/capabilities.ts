// Current Stage 1 actions, shared by the welcome screen and read-only help.
export const COACH_ASSISTANT_CAPABILITIES = [
  {
    name: "Working hours",
    description:
      "View, add or replace weekly hours, or set hours for a specific date.",
  },
  {
    name: "Days off",
    description:
      "View or add days off, then restore your usual hours when needed.",
  },
  {
    name: "Session types",
    description: "View, create, edit, archive or restore your session types.",
  },
  {
    name: "Training locations",
    description:
      "View, add, edit or deactivate locations; look up or change addresses; set a primary location.",
  },
  {
    name: "External athletes",
    description:
      "View, add or edit athletes, and send, resend or revoke their invitations.",
  },
] as const;

export const COACH_ASSISTANT_EXAMPLES = [
  { label: "Show my working hours", prompt: "Show my working hours" },
  { label: "Add working hours", prompt: "Help me add working hours." },
  { label: "Create a session type", prompt: "Help me create a session type." },
  {
    label: "Show all I can do",
    prompt: "What can you help me view, add or change?",
  },
] as const;

export const COACH_ASSISTANT_LIMITS =
  "Bookings, cancellations and rescheduling aren’t supported yet.";

export const COACH_ASSISTANT_HELP = [
  "I can help you view and change your coach setup.",
  ...COACH_ASSISTANT_CAPABILITIES.map(
    ({ name, description }) => `${name}: ${description}`,
  ),
  'For example, ask "Help me add working hours" or "Create a 60-minute private session type named Strength." Tell me which area you want help with, or exactly what you want to change. Address changes use verified map selection and Apply.',
  COACH_ASSISTANT_LIMITS,
  "Nothing has been changed.",
].join(" ");

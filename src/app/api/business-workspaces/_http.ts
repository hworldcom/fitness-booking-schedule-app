const statusCodes = {
  ready: 200,
  invalid: 400,
  "signed-out": 401,
  forbidden: 403,
  unavailable: 503,
} as const;

export function workspaceResponse(result: {
  status: keyof typeof statusCodes;
}) {
  return Response.json(result, {
    status: statusCodes[result.status],
    headers: { "cache-control": "private, no-store", vary: "Cookie" },
  });
}

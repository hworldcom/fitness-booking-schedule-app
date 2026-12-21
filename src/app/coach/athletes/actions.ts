"use server";
import {
  currentCoachAthletes,
  currentCoachCustomers,
} from "@/server/connections/coach-athletes-service";

export async function loadCoachAthletesAction(
  scope: unknown,
  filter: unknown,
  cursor: unknown = null,
) {
  return currentCoachAthletes(scope, filter, cursor);
}

export async function loadCoachCustomersAction(
  scope: unknown,
  filter: unknown,
  search: unknown,
  cursor: unknown = null,
) {
  return currentCoachCustomers(scope, filter, search, cursor);
}

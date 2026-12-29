import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { validateCoachWebsiteContent } from "@/domain/coach-website";
import {
  WebsiteContentErrorSummary,
  WebsiteFieldErrors,
} from "@/features/coaches/website/website-content-errors";

test("website error summary announces actual numbered problems and links each field to its inline error", () => {
  const { issues } = validateCoachWebsiteContent({
    brandLabel: "x".repeat(81),
    introduction: "one\ntwo",
  });
  const summary = renderToStaticMarkup(
    createElement(WebsiteContentErrorSummary, { prefix: "website", issues }),
  );
  assert.match(summary, /role="alert"/);
  assert.match(summary, /tabindex="-1"/);
  assert.match(summary, /aria-labelledby="website-errors-title"/);
  assert.match(summary, /href="#website-brandLabel"/);
  assert.match(summary, /href="#website-introduction"/);
  assert.match(summary, /Your draft is retained/);
  assert.doesNotMatch(summary, /duplicate|field limits/);
  const inline = renderToStaticMarkup(
    createElement(WebsiteFieldErrors, {
      id: "website-introduction-errors",
      issues: issues.filter((issue) => issue.field === "introduction"),
    }),
  );
  assert.match(inline, /id="website-introduction-errors"/);
  assert.match(inline, /Short introduction must be on one line/);
  assert.doesNotMatch(inline, /Brand label/);
  assert.equal(
    renderToStaticMarkup(
      createElement(WebsiteContentErrorSummary, {
        prefix: "website",
        issues: [],
      }),
    ),
    "",
  );
});

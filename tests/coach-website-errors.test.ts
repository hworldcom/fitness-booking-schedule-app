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
    links: [{ label: "", url: "" }],
  });
  const summary = renderToStaticMarkup(
    createElement(WebsiteContentErrorSummary, { prefix: "website", issues }),
  );
  assert.match(summary, /role="alert"/);
  assert.match(summary, /tabindex="-1"/);
  assert.match(summary, /aria-labelledby="website-errors-title"/);
  assert.match(summary, /href="#website-links-0-label"/);
  assert.match(summary, /href="#website-links-0-url"/);
  assert.match(summary, /Your draft is retained/);
  assert.doesNotMatch(summary, /duplicate|field limits/);
  const inline = renderToStaticMarkup(
    createElement(WebsiteFieldErrors, {
      id: "website-links-0-url-errors",
      issues: issues.filter((issue) => issue.field === "links.0.url"),
    }),
  );
  assert.match(inline, /id="website-links-0-url-errors"/);
  assert.match(inline, /Link 1 address is empty/);
  assert.doesNotMatch(inline, /label is empty/);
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

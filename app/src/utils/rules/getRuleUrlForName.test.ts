import { describe, expect, it } from "vitest";
import { applyUrlAsRuleNameIfEmpty, getRuleUrlForName } from "./getRuleUrlForName";

describe("getRuleUrlForName", () => {
  it("uses the first pair source URL", () => {
    expect(
      getRuleUrlForName({
        pairs: [{ source: { value: "  https://api.example.com/users  " } }],
      })
    ).toBe("https://api.example.com/users");
  });

  it("falls back to the page URL filter when source value is empty", () => {
    expect(
      getRuleUrlForName({
        pairs: [
          {
            source: {
              value: "",
              filters: [{ pageUrl: { value: "https://example.com" } }],
            },
          },
        ],
      })
    ).toBe("https://example.com");
  });

  it("returns an empty string when no URL is present", () => {
    expect(getRuleUrlForName({ pairs: [{ source: { value: "" } }] })).toBe("");
  });
});

describe("applyUrlAsRuleNameIfEmpty", () => {
  it("keeps a user-provided rule name", () => {
    const rule = {
      name: "Custom name",
      pairs: [{ source: { value: "https://api.example.com" } }],
    };

    expect(applyUrlAsRuleNameIfEmpty(rule)).toBe(rule);
  });

  it("uses the URL when the rule name is empty", () => {
    expect(
      applyUrlAsRuleNameIfEmpty({
        name: "   ",
        pairs: [{ source: { value: "https://api.example.com/users" } }],
      })
    ).toEqual({
      name: "https://api.example.com/users",
      pairs: [{ source: { value: "https://api.example.com/users" } }],
    });
  });
});

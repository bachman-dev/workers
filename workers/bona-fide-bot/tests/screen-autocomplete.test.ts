import type { StoredRule } from "@bachman-dev/workers-shared/screener";
import { describe, expect, it, vi } from "vitest";

import { type TargetSubcommand, suggestTargets } from "../src/commands/screen-autocomplete.ts";
import { storedRule } from "./interactions.ts";

vi.setConfig({ testTimeout: 10_000 });

const MAX_CHOICES = 25;
const MAX_LENGTH = 100;
const MANY_RULES = 40;
const LONG_NOTE_LENGTH = 150;
const LONG_LOCAL_PART = 90;

/** One autocomplete case: what's typed, in which subcommand, against which rules, and the values offered. */
interface Case {
  name: string;
  input: string;
  subcommand: TargetSubcommand;
  rules: StoredRule[];
  values: string[];
}

/**
 * Builds an address rule.
 *
 * @param {string} pattern - The address.
 * @param {Partial<StoredRule>} overrides - Other fields to set.
 * @returns {StoredRule} The rule.
 */
function address(pattern: string, overrides: Partial<StoredRule> = {}): StoredRule {
  return storedRule({ kind: "address", pattern, ...overrides });
}

/**
 * Builds a domain rule.
 *
 * @param {string} pattern - The host.
 * @param {Partial<StoredRule>} overrides - Other fields to set.
 * @returns {StoredRule} The rule.
 */
function domain(pattern: string, overrides: Partial<StoredRule> = {}): StoredRule {
  return storedRule({ kind: "domain", pattern, ...overrides });
}

/**
 * Builds an org rule.
 *
 * @param {string} pattern - The parent domain.
 * @param {Partial<StoredRule>} overrides - Other fields to set.
 * @returns {StoredRule} The rule.
 */
function org(pattern: string, overrides: Partial<StoredRule> = {}): StoredRule {
  return storedRule({ kind: "org", pattern, ...overrides });
}

/** The rules from the example: two addresses at a domain, and the domain itself. */
const EXAMPLE_RULES = [address("jane@example.com"), address("john@example.com"), domain("example.com")];

/** Rules across a parent domain, its subdomains, and an unrelated domain. */
const FAMILY_RULES = [
  address("jane@example.co.uk"),
  address("news@mail.example.co.uk"),
  domain("example.co.uk", { list: "deny" }),
  domain("shop.example.co.uk"),
  domain("deep.shop.example.co.uk"),
  org("example.co.uk"),
  domain("example.org"),
  address("jane@example.org"),
];

const cases: Case[] = [
  {
    name: "a domain shows its own rule, then the addresses at it",
    input: "example.com",
    subcommand: "allow",
    rules: EXAMPLE_RULES,
    values: ["example.com", "jane@example.com", "john@example.com"],
  },
  {
    name: "an existing address shows the sibling address and the domain",
    input: "jane@example.com",
    subcommand: "allow",
    rules: EXAMPLE_RULES,
    values: ["jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "deny shows the same rules as allow",
    input: "jane@example.com",
    subcommand: "deny",
    rules: EXAMPLE_RULES,
    values: ["jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "a new address is offered first, with the rules for its domain under it",
    input: "new@example.com",
    subcommand: "allow",
    rules: EXAMPLE_RULES,
    values: ["new@example.com", "jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "remove never offers a new rule",
    input: "new@example.com",
    subcommand: "remove",
    rules: EXAMPLE_RULES,
    values: ["jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "a subdomain shows its parent's org rule and addresses, but not another domain",
    input: "shop.example.co.uk",
    subcommand: "remove",
    rules: FAMILY_RULES,
    values: [
      "shop.example.co.uk",
      "jane@example.co.uk",
      "deep.shop.example.co.uk",
      "example.co.uk",
      "org:example.co.uk",
      "news@mail.example.co.uk",
    ],
  },
  {
    name: "a parent domain shows its subdomains' rules",
    input: "org:example.co.uk",
    subcommand: "remove",
    rules: FAMILY_RULES,
    values: [
      "org:example.co.uk",
      "jane@example.co.uk",
      "example.co.uk",
      "news@mail.example.co.uk",
      "deep.shop.example.co.uk",
      "shop.example.co.uk",
    ],
  },
  {
    name: "a sibling subdomain shares the parent domain",
    input: "news@blog.example.co.uk",
    subcommand: "remove",
    rules: FAMILY_RULES,
    values: [
      "jane@example.co.uk",
      "example.co.uk",
      "org:example.co.uk",
      "news@mail.example.co.uk",
      "deep.shop.example.co.uk",
      "shop.example.co.uk",
    ],
  },
  {
    name: "two sites on a private suffix don't share a parent",
    input: "one.github.io",
    subcommand: "remove",
    rules: [domain("two.github.io"), domain("deep.one.github.io")],
    values: ["deep.one.github.io"],
  },
  {
    name: "partial input falls back to rules that contain it",
    input: "exa",
    subcommand: "remove",
    rules: [...EXAMPLE_RULES, org("example.co.uk"), domain("other.example.org")],
    values: ["jane@example.com", "john@example.com", "example.com", "other.example.org", "org:example.co.uk"],
  },
  {
    name: "a partial address falls back to addresses that contain it",
    input: "jane@exa",
    subcommand: "allow",
    rules: [...EXAMPLE_RULES, address("jane@example.org")],
    values: ["jane@exa", "jane@example.com", "jane@example.org"],
  },
  {
    name: "an address whose domain is half typed still finds the address it's part of",
    input: "jane@example.c",
    subcommand: "allow",
    rules: EXAMPLE_RULES,
    values: ["jane@example.c", "jane@example.com"],
  },
  {
    name: "a domain that's a prefix of others shows them after its related rules, once each",
    input: "example.co",
    subcommand: "allow",
    rules: [...EXAMPLE_RULES, org("example.co.uk"), domain("example.org"), address("ann@shop.example.co")],
    values: [
      "example.co",
      "ann@shop.example.co",
      "jane@example.com",
      "john@example.com",
      "example.com",
      "org:example.co.uk",
    ],
  },
  {
    name: "a +tag and mixed case still find the address, and aren't offered as new",
    input: "  Jane+News@Example.COM. ",
    subcommand: "allow",
    rules: EXAMPLE_RULES,
    values: ["jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "ORG: in capitals reads as an org rule",
    input: "ORG:Example.com",
    subcommand: "allow",
    rules: [...EXAMPLE_RULES, org("example.com")],
    values: ["org:example.com", "jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "a domain typed as is isn't the org rule for it, so it's offered as new",
    input: "example.com",
    subcommand: "deny",
    rules: [org("example.com")],
    values: ["example.com", "org:example.com"],
  },
  {
    name: "groups go exact, same host, subdomain or parent, then same parent; kinds address, domain, org",
    input: "mail.example.com",
    subcommand: "remove",
    rules: [
      org("example.com"),
      domain("example.com"),
      address("ann@example.com"),
      domain("a.mail.example.com"),
      address("zed@mail.example.com"),
      address("amy@mail.example.com"),
      org("mail.example.com"),
      domain("mail.example.com"),
      address("bob@other.example.com"),
    ],
    values: [
      "mail.example.com",
      "amy@mail.example.com",
      "zed@mail.example.com",
      "org:mail.example.com",
      "ann@example.com",
      "a.mail.example.com",
      "example.com",
      "org:example.com",
      "bob@other.example.com",
    ],
  },
  {
    name: "unrelated rules are left out",
    input: "example.net",
    subcommand: "remove",
    rules: EXAMPLE_RULES,
    values: [],
  },
  {
    name: "nothing typed offers every rule to remove, in the Screener's order",
    input: "",
    subcommand: "remove",
    rules: [domain("example.org"), ...EXAMPLE_RULES],
    values: ["example.org", "jane@example.com", "john@example.com", "example.com"],
  },
  {
    name: "nothing typed offers nothing to allow",
    input: "  ",
    subcommand: "allow",
    rules: EXAMPLE_RULES,
    values: [],
  },
  {
    name: "nothing typed offers nothing to deny",
    input: "",
    subcommand: "deny",
    rules: EXAMPLE_RULES,
    values: [],
  },
  {
    name: "a rule longer than a choice's value can be is left out",
    input: "example.com",
    subcommand: "remove",
    rules: [address(`${"a".repeat(LONG_LOCAL_PART)}@example.com`), domain("example.com")],
    values: ["example.com"],
  },
  {
    name: "a target too long to be a choice isn't offered as new",
    input: `${"a".repeat(LONG_LOCAL_PART)}@example.com`,
    subcommand: "allow",
    rules: [domain("example.com")],
    values: ["example.com"],
  },
];

describe("suggestTargets", () => {
  it.for(cases)("$name", ({ input, subcommand, rules, values }) => {
    expect.hasAssertions();

    const choices = suggestTargets(input, subcommand, rules);

    expect(choices.map((choice) => choice.value)).toStrictEqual(values);
  });

  it("names each rule by its value, kind, list and note, and a new target as a new rule", () => {
    expect.hasAssertions();
    const rules = [
      address("jane@example.com", { note: "Newsletter\nweekly" }),
      domain("example.com", { list: "deny" }),
    ];

    const choices = suggestTargets("John@Example.com", "allow", rules);

    expect(choices).toStrictEqual([
      { name: "John@Example.com · new rule", value: "John@Example.com" },
      { name: "jane@example.com · address · allow · Newsletter weekly", value: "jane@example.com" },
      { name: "example.com · domain · deny", value: "example.com" },
    ]);
  });

  it("trims a long note so the name fits, and never the value", () => {
    expect.hasAssertions();
    const rules = [org("example.co.uk", { list: "deny", note: "n".repeat(LONG_NOTE_LENGTH) })];

    const [choice] = suggestTargets("example.co.uk", "remove", rules);

    expect(choice?.value).toBe("org:example.co.uk");
    expect(choice?.name).toHaveLength(MAX_LENGTH);
    expect(choice?.name.startsWith("org:example.co.uk · org · deny · nnn")).toBe(true);
    expect(choice?.name.endsWith("n…")).toBe(true);
  });

  it("caps the choices at 25, after the new rule", () => {
    expect.hasAssertions();
    const rules = Array.from({ length: MANY_RULES }, (_value, index) =>
      address(`sender${String(index).padStart(2, "0")}@example.com`),
    );

    const allowed = suggestTargets("new@example.com", "allow", rules);
    const removable = suggestTargets("", "remove", rules);

    expect(allowed).toHaveLength(MAX_CHOICES);
    expect(allowed[0]?.value).toBe("new@example.com");
    expect(allowed.at(-1)?.value).toBe("sender23@example.com");
    expect(removable).toHaveLength(MAX_CHOICES);
    expect(removable.at(-1)?.value).toBe("sender24@example.com");
  });
});

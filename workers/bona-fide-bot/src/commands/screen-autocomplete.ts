import type { APIApplicationCommandOptionChoice } from "@bachman-dev/workers-shared/discord";
import type { RuleKind, StoredRule } from "@bachman-dev/workers-shared/screener";
import { getDomain } from "tldts";

/** The most choices Discord shows for one autocomplete. */
const MAX_CHOICES = 25;
/** The longest name or value Discord takes on a choice. */
const MAX_CHOICE_LENGTH = 100;
/** What a target starts with to name a parent domain and every subdomain under it, as /screen reads it. */
const ORG_PREFIX = "org:";
/** What separates the parts of a choice's name. */
const SEPARATOR = " · ";
/** What a trimmed note ends with. */
const ELLIPSIS = "…";
/** The fewest characters of a note worth showing before the ellipsis. */
const MIN_NOTE_LENGTH = 1;

/** How closely a rule relates to the target typed so far, closest first. */
const Relation = {
  Exact: 0,
  SameHost: 1,
  Subdomain: 2,
  SameParent: 3,
  Substring: 4,
} as const;

/** How closely a rule relates to the target typed so far. */
type Relation = (typeof Relation)[keyof typeof Relation];

/** The order of kinds within a relation: the most specific first, as the Screener lists them. */
const KIND_ORDER: Readonly<Record<RuleKind, number>> = { address: 0, domain: 1, org: 2 };

/** The subcommands of /screen whose `target` is autocompleted. */
type TargetSubcommand = "allow" | "deny" | "remove";

/** The target typed so far, read the way /screen reads it. */
interface Typed {
  /** The target as typed, trimmed, to offer as a new rule. */
  raw: string;
  /** The rest of the target after `org:`, lowercased, with a `+tag` stripped from an address. */
  text: string;
  /** The target as /screen would store it: `text`, with `org:` in front for an org rule. */
  value: string;
  /** The host: the part after the last `@`, without a leading `@` or a trailing dot. */
  host: string;
  /** The host's parent domain, or `null` while it doesn't have one yet. */
  parent: string | null;
}

/** A rule that relates to the target typed so far. */
interface Match {
  rule: StoredRule;
  value: string;
  relation: Relation;
}

/**
 * Finds the parent domain of a host with the Public Suffix List, as mail-screener's orgDomain() does, so
 * `shop.example.co.uk` gives `example.co.uk`. Private suffixes count too, so one `github.io` site isn't related to
 * every other.
 *
 * @param {string} host - A lowercased host.
 * @returns {string | null} The registrable domain, or `null` if the host has none (yet).
 */
function parentDomain(host: string): string | null {
  return host === "" ? null : getDomain(host, { allowPrivateDomains: true });
}

/**
 * Strips a `+tag` from an address's local part, as the Screener does.
 *
 * @param {string} address - A lowercased address with an `@`.
 * @returns {string} The address without the tag.
 */
function stripTag(address: string): string {
  const atIndex = address.lastIndexOf("@");
  const local = address.slice(0, atIndex);
  const [untagged = ""] = local.split("+");
  return `${untagged === "" ? local : untagged}${address.slice(atIndex)}`;
}

/**
 * Reads the target typed so far the way /screen's parseTarget() does: trimmed, lowercased, and without a leading
 * `org:`.
 *
 * @param {string} input - The `target` option's value so far.
 * @returns {Typed} The target, its host and its parent domain.
 */
function readTyped(input: string): Typed {
  const raw = input.trim();
  const lowered = raw.toLowerCase();
  const isOrg = lowered.startsWith(ORG_PREFIX);
  const rest = (isOrg ? lowered.slice(ORG_PREFIX.length) : lowered).trim();
  const atIndex = rest.lastIndexOf("@");
  const host = (atIndex === -1 ? rest : rest.slice(atIndex + 1)).replace(/^@/v, "").replace(/\.$/v, "");
  const text = atIndex === -1 ? host : stripTag(`${rest.slice(0, atIndex)}@${host}`);
  return { raw, text, value: isOrg ? `${ORG_PREFIX}${text}` : text, host, parent: parentDomain(host) };
}

/**
 * Finds a rule's host: the part after the `@` for an address, or the pattern for a domain or org rule.
 *
 * @param {StoredRule} rule - The rule.
 * @returns {string} The host.
 */
function ruleHost(rule: StoredRule): string {
  return rule.kind === "address" ? rule.pattern.slice(rule.pattern.lastIndexOf("@") + 1) : rule.pattern;
}

/**
 * Writes a rule as a target /screen reads back as the same rule.
 *
 * @param {StoredRule} rule - The rule.
 * @returns {string} The address, the host, or `org:<host>` for an org rule.
 */
function ruleValue(rule: StoredRule): string {
  return rule.kind === "org" ? `${ORG_PREFIX}${rule.pattern}` : rule.pattern;
}

/**
 * Checks whether one host is a subdomain of the other, either way round.
 *
 * @param {string} first - A host.
 * @param {string} second - Another host.
 * @returns {boolean} Whether either is under the other.
 */
function isSubdomainEitherWay(first: string, second: string): boolean {
  return first.endsWith(`.${second}`) || second.endsWith(`.${first}`);
}

/**
 * Works out how a rule relates to the target typed so far.
 *
 * @param {StoredRule} rule - The rule.
 * @param {string} value - The rule as a target, from {@link ruleValue}.
 * @param {Typed} typed - The target typed so far.
 * @returns {Relation | null} How closely it relates, or `null` if it doesn't.
 */
function relate(rule: StoredRule, value: string, typed: Typed): Relation | null {
  if (value === typed.value) {
    return Relation.Exact;
  }
  const host = ruleHost(rule);
  if (typed.host !== "") {
    if (host === typed.host) {
      return Relation.SameHost;
    }
    if (isSubdomainEitherWay(host, typed.host)) {
      return Relation.Subdomain;
    }
    if (typed.parent !== null && parentDomain(host) === typed.parent) {
      return Relation.SameParent;
    }
  }
  // The target may still be being typed, and tldts finds a parent as soon as there's a dot (`example.c`), so rules that
  // contain it always come last
  if (rule.pattern.includes(typed.text)) {
    return Relation.Substring;
  }
  return null;
}

/**
 * Orders two matches: the closer relation first, then the more specific kind, then by pattern.
 *
 * @param {Match} first - A match.
 * @param {Match} second - Another match.
 * @returns {number} Negative if `first` goes first, positive if `second` does.
 */
function compareMatches(first: Match, second: Match): number {
  if (first.relation !== second.relation) {
    return first.relation - second.relation;
  }
  if (first.rule.kind !== second.rule.kind) {
    return KIND_ORDER[first.rule.kind] - KIND_ORDER[second.rule.kind];
  }
  if (first.rule.pattern === second.rule.pattern) {
    return 0;
  }
  return first.rule.pattern < second.rule.pattern ? -1 : 1;
}

/**
 * Shortens text to a length, ending it with an ellipsis, without splitting a character in two.
 *
 * @param {string} text - The text.
 * @param {number} maxLength - The longest it may be, in UTF-16 code units as Discord counts them.
 * @returns {string} The text, shortened if it was longer.
 */
function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  let kept = "";
  for (const character of text) {
    if (kept.length + character.length + ELLIPSIS.length > maxLength) {
      break;
    }
    kept += character;
  }
  return `${kept.trimEnd()}${ELLIPSIS}`;
}

/**
 * Names a rule's choice: its value, kind and list, then as much of its note as fits in Discord's 100 characters.
 *
 * @param {StoredRule} rule - The rule.
 * @param {string} value - The rule as a target.
 * @returns {string} The name, e.g. `jane@example.com · address · allow · Newsletter`.
 */
function choiceName(rule: StoredRule, value: string): string {
  const described = `${value}${SEPARATOR}${rule.kind}${SEPARATOR}${rule.list}`;
  if (described.length > MAX_CHOICE_LENGTH) {
    return value;
  }
  const note = rule.note?.replaceAll(/\s+/gv, " ").trim() ?? "";
  const room = MAX_CHOICE_LENGTH - described.length - SEPARATOR.length;
  if (note === "" || room < MIN_NOTE_LENGTH + ELLIPSIS.length) {
    return described;
  }
  return `${described}${SEPARATOR}${truncate(note, room)}`;
}

/**
 * Turns a rule into a choice.
 *
 * @param {StoredRule} rule - The rule.
 * @param {string} value - The rule as a target.
 * @returns {APIApplicationCommandOptionChoice} The choice.
 */
function ruleChoice(rule: StoredRule, value: string): APIApplicationCommandOptionChoice {
  return { name: choiceName(rule, value), value };
}

/**
 * Offers the target as typed as a new rule, so picking the highlighted choice never lands on an existing rule.
 *
 * @param {string} raw - The target as typed, trimmed.
 * @returns {APIApplicationCommandOptionChoice} The choice.
 */
function newRuleChoice(raw: string): APIApplicationCommandOptionChoice {
  const name = `${raw}${SEPARATOR}new rule`;
  return { name: name.length > MAX_CHOICE_LENGTH ? raw : name, value: raw };
}

/**
 * Suggests targets for /screen allow, deny and remove from the sender rules: the rules for the sender typed so far, its
 * host and its parent domain, so a rule that's already there, or one close to it, shows before another is added.
 *
 * @param {string} input - The `target` option's value so far.
 * @param {TargetSubcommand} subcommand - The subcommand being typed.
 * @param {readonly StoredRule[]} rules - Every rule, from listSenders().
 * @returns {APIApplicationCommandOptionChoice[]} At most 25 choices, closest first. For allow and deny, a target that
 *   isn't a rule yet comes first as a new rule.
 */
function suggestTargets(
  input: string,
  subcommand: TargetSubcommand,
  rules: readonly StoredRule[],
): APIApplicationCommandOptionChoice[] {
  const listed = rules
    .map((rule) => {
      return { rule, value: ruleValue(rule) };
    })
    .filter(({ value }) => value.length <= MAX_CHOICE_LENGTH);
  const typed = readTyped(input);

  if (typed.text === "") {
    // Nothing typed yet: offer rules to remove, but nothing to add
    return subcommand === "remove"
      ? listed.slice(0, MAX_CHOICES).map(({ rule, value }) => ruleChoice(rule, value))
      : [];
  }

  const matches: Match[] = [];
  for (const { rule, value } of listed) {
    const relation = relate(rule, value, typed);
    if (relation !== null) {
      matches.push({ rule, value, relation });
    }
  }
  matches.sort(compareMatches);

  const choices = matches.map(({ rule, value }) => ruleChoice(rule, value));
  const isNew = !matches.some((match) => match.relation === Relation.Exact);
  if (subcommand !== "remove" && isNew && typed.raw.length <= MAX_CHOICE_LENGTH) {
    choices.unshift(newRuleChoice(typed.raw));
  }
  return choices.slice(0, MAX_CHOICES);
}

export { suggestTargets };
export type { TargetSubcommand };

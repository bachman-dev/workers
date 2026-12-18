import {
  type APICollapsibleComponent,
  type APICollapsibleItem,
  type APIComponentInCollapsibleItem,
  type APIContainerComponent,
  type APITextDisplayComponent,
  ComponentType,
  MAX_TOTAL_COMPONENTS_PER_MESSAGE,
  countComponents,
  countTextLength,
  splitComponentsToMessages,
} from "@bachman-dev/workers-shared/discord";
import { describe, expect, it, vi } from "vitest";

/** The most items Discord allows in one collapsible. */
const MAX_COLLAPSIBLE_ITEMS = 10;

vi.setConfig({ testTimeout: 10_000 });

/**
 * Builds a text display component.
 *
 * @param {string} content - The text to show.
 * @returns {APITextDisplayComponent} The component.
 */
function text(content: string): APITextDisplayComponent {
  return { type: ComponentType.TextDisplay, content };
}

/**
 * Builds a collapsible item labeled "Item".
 *
 * @param {APIComponentInCollapsibleItem[]} components - What the item shows when expanded.
 * @returns {APICollapsibleItem} The item.
 */
function item(components: APIComponentInCollapsibleItem[]): APICollapsibleItem {
  return { label: "Item", components };
}

/**
 * Builds a collapsible with the given number of items, each holding the given number of text displays.
 *
 * @param {number} items - How many items.
 * @param {number} componentsPerItem - How many text displays in each item.
 * @returns {APICollapsibleComponent} The collapsible.
 */
function collapsible(items: number, componentsPerItem: number): APICollapsibleComponent {
  return {
    type: ComponentType.Collapsible,
    items: Array.from({ length: items }, () => item(Array.from({ length: componentsPerItem }, () => text("text")))),
  };
}

describe("countComponents", () => {
  it("counts a collapsible and the components in its items, but not the items", () => {
    expect.hasAssertions();

    // 1 collapsible + 2 items × 3 text displays
    expect(countComponents(collapsible(2, 3))).toBe(7);
  });

  it("counts a collapsible inside a container, with sections in its items", () => {
    expect.hasAssertions();

    const component: APIContainerComponent = {
      type: ComponentType.Container,
      components: [
        text("heading"),
        {
          type: ComponentType.Collapsible,
          items: [
            item([
              text("body"),
              {
                type: ComponentType.Section,
                components: [text("section")],
                accessory: { type: ComponentType.Thumbnail, media: { url: "https://example.com/avatar.png" } },
              },
            ]),
          ],
        },
      ],
    };

    // Container, heading, collapsible, body, and the section with its text display and thumbnail
    expect(countComponents(component)).toBe(7);
  });
});

describe("countTextLength", () => {
  it("counts the labels, descriptions and text inside a collapsible", () => {
    expect.hasAssertions();

    const component: APICollapsibleComponent = {
      type: ComponentType.Collapsible,
      items: [
        { label: "Comment", description: "From a user", components: [text("Hello"), text("World")] },
        { label: "Body text", components: [text("Some body")] },
      ],
    };

    expect(countTextLength(component)).toBe(
      "Comment".length +
        "From a user".length +
        "Hello".length +
        "World".length +
        "Body text".length +
        "Some body".length,
    );
  });
});

describe("splitComponentsToMessages", () => {
  it("fits a collapsible whose items' components are within the limit", () => {
    expect.hasAssertions();

    // Ten items of three components are 31 components, which would be 41 if the items counted too
    const result = splitComponentsToMessages("message", [collapsible(MAX_COLLAPSIBLE_ITEMS, 3)]);

    expect(result.errors).toHaveLength(0);
    expect(result.messages).toHaveLength(1);
  });

  it("reports a collapsible whose items' components exceed the limit", () => {
    expect.hasAssertions();

    // Ten items of four components are 41 components
    const component = collapsible(MAX_COLLAPSIBLE_ITEMS, 4);
    const result = splitComponentsToMessages("message", [component]);

    expect(result.messages).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.component).toStrictEqual(component);
    expect(result.errors[0]?.componentCount).toBe(MAX_TOTAL_COMPONENTS_PER_MESSAGE + 1);
  });

  it("starts a new message when a collapsible would push the current one over the limit", () => {
    expect.hasAssertions();

    // 31 components, then 1 + 10 more
    const first = collapsible(MAX_COLLAPSIBLE_ITEMS, 3);
    const second = collapsible(MAX_COLLAPSIBLE_ITEMS, 1);
    const result = splitComponentsToMessages("webhook", [first, second]);

    expect(countComponents(first) + countComponents(second)).toBeGreaterThan(MAX_TOTAL_COMPONENTS_PER_MESSAGE);
    expect(result.errors).toHaveLength(0);
    expect(result.indices).toStrictEqual([[0], [1]]);
  });
});

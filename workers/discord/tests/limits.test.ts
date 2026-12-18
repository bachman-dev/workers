import {
  type APIActionRowComponent,
  type APICollapsibleComponent,
  type APICollapsibleItem,
  type APIComponentInCollapsibleItem,
  type APIComponentInMessageActionRow,
  type APIContainerComponent,
  type APIMenuActionItemComponent,
  type APIOverflowMenuComponent,
  type APISectionComponent,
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

/** Sections that, each with an overflow menu of two items, fit in one message only because groups don't count. */
const SECTIONS_THAT_FIT = 7;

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

/**
 * Builds a menu action item that sends an interaction when clicked.
 *
 * @param {string} label - The item's label.
 * @param {string} [description] - Text shown below the label.
 * @returns {APIMenuActionItemComponent} The menu action item.
 */
function menuItem(label: string, description?: string): APIMenuActionItemComponent {
  return {
    type: ComponentType.MenuActionItem,
    label,
    custom_id: `menu:${label}`,
    ...(description === undefined ? {} : { description }),
  };
}

/**
 * Builds an overflow menu with the given number of groups, each holding the given number of menu action items.
 *
 * @param {number} groups - How many groups.
 * @param {number} itemsPerGroup - How many menu action items in each group.
 * @returns {APIOverflowMenuComponent} The overflow menu.
 */
function overflowMenu(groups: number, itemsPerGroup: number): APIOverflowMenuComponent {
  return {
    type: ComponentType.OverflowMenu,
    groups: Array.from({ length: groups }, (_group, group) => {
      return {
        components: Array.from({ length: itemsPerGroup }, (_item, index) => menuItem(`Action ${group}.${index}`)),
      };
    }),
  };
}

/**
 * Builds a section with one text display and an overflow menu of one group with two items as its accessory.
 *
 * @returns {APISectionComponent} The section.
 */
function sectionWithMenu(): APISectionComponent {
  return { type: ComponentType.Section, components: [text("section")], accessory: overflowMenu(1, 2) };
}

/**
 * Builds a container holding the given number of sections from {@link sectionWithMenu}.
 *
 * @param {number} sections - How many sections.
 * @returns {APIContainerComponent} The container.
 */
function containerOfSectionsWithMenus(sections: number): APIContainerComponent {
  return { type: ComponentType.Container, components: Array.from({ length: sections }, () => sectionWithMenu()) };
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

describe("countComponents with overflow menus", () => {
  it("counts an overflow menu and its menu action items, but not its groups", () => {
    expect.hasAssertions();

    // 1 overflow menu + 2 groups × 3 menu action items
    expect(countComponents(overflowMenu(2, 3))).toBe(7);
  });

  it("counts an overflow menu with no items as one component", () => {
    expect.hasAssertions();

    expect(countComponents(overflowMenu(1, 0))).toBe(1);
  });

  it("counts an overflow menu in an action row", () => {
    expect.hasAssertions();

    const component: APIActionRowComponent<APIComponentInMessageActionRow> = {
      type: ComponentType.ActionRow,
      components: [overflowMenu(2, 2)],
    };

    // Action row, overflow menu, and 4 menu action items
    expect(countComponents(component)).toBe(6);
  });

  it("counts an overflow menu in a section's accessory", () => {
    expect.hasAssertions();

    // Section, text display, overflow menu, and 2 menu action items
    expect(countComponents(sectionWithMenu())).toBe(5);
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

describe("countTextLength with overflow menus", () => {
  it("counts group labels and menu action item labels and descriptions", () => {
    expect.hasAssertions();

    const component: APIOverflowMenuComponent = {
      type: ComponentType.OverflowMenu,
      groups: [
        { label: "Manage", components: [menuItem("Edit", "Change the message"), menuItem("Delete")] },
        { components: [menuItem("Report", "Flag for review")] },
      ],
    };

    expect(countTextLength(component)).toBe(
      "Manage".length +
        "Edit".length +
        "Change the message".length +
        "Delete".length +
        "Report".length +
        "Flag for review".length,
    );
  });

  it("counts an overflow menu's text in a section's accessory", () => {
    expect.hasAssertions();

    const component: APISectionComponent = {
      type: ComponentType.Section,
      components: [text("Hello")],
      accessory: {
        type: ComponentType.OverflowMenu,
        groups: [{ label: "More", components: [menuItem("Pin")] }],
      },
    };

    expect(countTextLength(component)).toBe("Hello".length + "More".length + "Pin".length);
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

describe("splitComponentsToMessages with overflow menus", () => {
  it("fits overflow menus whose menu action items are within the limit", () => {
    expect.hasAssertions();

    // 1 container + 7 sections × 5 components is 36, which would be 43 if the groups counted too
    const component = containerOfSectionsWithMenus(SECTIONS_THAT_FIT);
    const result = splitComponentsToMessages("message", [component]);

    expect(countComponents(component)).toBe(36);
    expect(result.errors).toHaveLength(0);
    expect(result.messages).toHaveLength(1);
  });

  it("reports overflow menus whose menu action items exceed the limit", () => {
    expect.hasAssertions();

    // 1 container + 8 sections × 5 components is 41
    const component = containerOfSectionsWithMenus(SECTIONS_THAT_FIT + 1);
    const result = splitComponentsToMessages("message", [component]);

    expect(result.messages).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.component).toStrictEqual(component);
    expect(result.errors[0]?.componentCount).toBe(MAX_TOTAL_COMPONENTS_PER_MESSAGE + 1);
  });

  it("starts a new message when an overflow menu's items would push the current one over the limit", () => {
    expect.hasAssertions();

    // 36 components, then an action row, an overflow menu and 3 menu action items
    const first = containerOfSectionsWithMenus(SECTIONS_THAT_FIT);
    const second: APIActionRowComponent<APIComponentInMessageActionRow> = {
      type: ComponentType.ActionRow,
      components: [overflowMenu(1, 3)],
    };
    const result = splitComponentsToMessages("webhook", [first, second]);

    expect(countComponents(first) + countComponents(second)).toBeGreaterThan(MAX_TOTAL_COMPONENTS_PER_MESSAGE);
    expect(result.errors).toHaveLength(0);
    expect(result.indices).toStrictEqual([[0], [1]]);
  });
});

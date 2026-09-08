import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownPreview } from "./MarkdownPreview";

describe("MarkdownPreview", () => {
  it("returns null for empty source", () => {
    const { container } = render(<MarkdownPreview source="   " />);
    expect(container.firstChild).toBeNull();
  });

  it("renders hyperlink with safe attributes", () => {
    render(<MarkdownPreview source="[Example](https://example.com/path)" />);
    const a = screen.getByRole("link", { name: "Example" });
    expect(a).toHaveAttribute("href", "https://example.com/path");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders GFM bullet list", () => {
    render(<MarkdownPreview source={"- alpha\n- beta"} />);
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(screen.getByText("beta")).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
  });

  it("renders numbered list", () => {
    render(<MarkdownPreview source={"1. first item\n2. second item"} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("first item");
    expect(items[1]).toHaveTextContent("second item");
    expect(screen.getByRole("list")).toBeInTheDocument();
  });
});

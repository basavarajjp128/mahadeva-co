import { existsSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listPublicGalleryItems } = vi.hoisted(() => ({
  listPublicGalleryItems: vi.fn(),
}));

vi.mock("@/server/gallery", () => ({ listPublicGalleryItems }));

import GalleryPage from "@/app/(site)/gallery/page";
import { galleryItems } from "@/data/gallery";

describe("gallery page", () => {
  beforeEach(() => {
    listPublicGalleryItems.mockReset().mockResolvedValue([]);
  });

  it("renders eight described subjects with supplied photos and explicit placeholders", async () => {
    render(await GalleryPage());

    expect(
      screen.getByRole("heading", { level: 1, name: "From Coconut Farms to Copra" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("figure")).toHaveLength(8);
    expect(screen.getAllByRole("img")).toHaveLength(8);
    expect(screen.getByText("Copra drying photo to be added")).toBeInTheDocument();
    expect(screen.getByText("Copra sacks photo to be added")).toBeInTheDocument();
    expect(screen.getByText("25 kg packaging photo to be added")).toBeInTheDocument();
    expect(screen.getByText("Wholesale dispatch photo to be added")).toBeInTheDocument();
  });

  it("keeps every supplied gallery image path present in public assets", () => {
    const suppliedImages = galleryItems.flatMap((item) => (item.image ? [item.image] : []));

    expect(suppliedImages).toHaveLength(4);
    for (const imagePath of suppliedImages) {
      expect(existsSync(join(process.cwd(), "public", imagePath.slice(1)))).toBe(true);
    }
  });

  it("provides keyboard-accessible full-size image links with descriptive alternatives", async () => {
    render(await GalleryPage());

    const firstImageLink = screen.getByRole("link", {
      name: "Open full-size image: Coconut plantation",
    });
    expect(firstImageLink).toHaveAttribute("href", "/images/gallery/coconut-plantation.avif");
    expect(firstImageLink).toHaveAttribute("target", "_blank");
    expect(within(firstImageLink).getByRole("img")).toHaveAttribute(
      "alt",
      "Aerial view across a lush coconut palm plantation.",
    );
  });

  it("shows admin-uploaded gallery items before the bundled subjects", async () => {
    listPublicGalleryItems.mockResolvedValueOnce([
      {
        id: "gallery-11111111-1111-4111-8111-111111111111",
        title: "Freshly loaded sacks",
        description: "Sacks ready for dispatch at the warehouse.",
        alt: "Stacked copra sacks loaded for dispatch.",
        image: "/uploads/gallery/11111111-1111-4111-8111-111111111111.jpg",
      },
    ]);

    render(await GalleryPage());

    expect(screen.getAllByRole("figure")).toHaveLength(9);
    const firstImageLink = screen.getAllByRole("link", {
      name: /^Open full-size image:/,
    })[0];
    expect(firstImageLink).toHaveAccessibleName("Open full-size image: Freshly loaded sacks");
    expect(firstImageLink).toHaveAttribute(
      "href",
      "/uploads/gallery/11111111-1111-4111-8111-111111111111.jpg",
    );
    expect(within(firstImageLink).getByRole("img")).toHaveAttribute(
      "alt",
      "Stacked copra sacks loaded for dispatch.",
    );
    expect(screen.getAllByText("Sacks ready for dispatch at the warehouse.")).toHaveLength(2);
  });
});

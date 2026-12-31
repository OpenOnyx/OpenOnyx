// @vitest-environment jsdom
import { expect, it } from "vitest";
import { SearchQuery } from "@codemirror/search";
import { previewMatches } from "../src/components/editor/SearchReplace";

it("finds visible phrases across markup without altering controls or joining paragraphs", () => {
  const root = document.createElement("div");
  root.innerHTML = '<p>At <em>low</em> water</p><p>LOW water</p><button>Low water</button><p hidden>Low water</p>';
  const original = root.innerHTML;
  const find = (search: string, caseSensitive = false) =>
    previewMatches(root, new SearchQuery({ search, caseSensitive })).map(range => range.toString());
  expect(find("low water")).toEqual(["low water", "LOW water"]);
  expect(find("low water", true)).toEqual(["low water"]);
  expect(find("waterLOW")).toEqual([]);
  expect(root.innerHTML).toEqual(original);
});

it("supports whole words and incomplete regex patterns in the rendered note", () => {
  const root = document.createElement("div");
  root.innerHTML = "<p>abc abcde <b>ABC</b></p>";
  expect(previewMatches(root, new SearchQuery({ search: "abc", wholeWord: true }))).toHaveLength(2);
  expect(previewMatches(root, new SearchQuery({ search: "(", regexp: true }))).toEqual([]);
});

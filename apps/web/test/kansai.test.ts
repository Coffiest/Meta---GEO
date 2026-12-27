import { expect, it } from "vitest";
import { toKansai } from "@/lib/kansai";

it("「だから」は、文の頭なら「せやから」、名詞に付くなら「やから」", () => {
  expect(toKansai("レイズはできない場面だから、二択。")).toContain("場面やから、");
  expect(toKansai("勝率が足りない。だから、降りる。")).toContain("。せやから、");
});

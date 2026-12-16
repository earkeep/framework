/** The pages the server writes for the range examples (`resume_range_templates.ts`): `test/ssr/resume_ranges.test.ts` pins them, the client tests parse them. */
import type { tags } from "./resume_range_templates.ts";

export const pages: Record<(typeof tags)[number], string> = {
  "ek-words":
    '<ek-words><p>ab</p><script type="application/earkeep+json">{"v":7,"c":0,"s":4111221743,"p":[{"k":6,"a":[0],"r":0,"m":0,"l":2,"i":[{"k":0,"g":0,"f":0,"l":1},{"k":0,"g":0,"f":1}]}]}</script></ek-words>',
  "ek-mix":
    '<ek-mix><p>a<b>Ada</b>Adad</p><script type="application/earkeep+json">{"v":7,"c":1,"s":1977099521,"p":[{"k":6,"a":[0],"r":0,"m":1,"l":4,"i":[{"k":0,"g":0,"f":0},{"k":5,"r":0,"f":1,"m":1,"q":[{"k":0,"a":[0],"g":0,"f":0}]},{"k":5,"r":1,"m":0},{"k":6,"r":1,"m":0,"l":4,"i":[{"k":0,"g":1,"f":0,"l":3},{"k":0,"g":1,"f":3}]}]}]}</script></ek-mix>',
  "ek-edges":
    '<ek-edges><p>pre hi <b>Ada</b> tail!</p><script type="application/earkeep+json">{"v":7,"c":2,"s":1977099521,"p":[{"k":5,"a":[0],"r":0,"f":4,"m":1,"l":5,"q":[{"k":0,"a":[0],"g":0,"f":0}]}]}</script></ek-edges>',
  "ek-bare":
    '<ek-bare><p>hello Ada</p><script type="application/earkeep+json">{"v":7,"c":3,"s":4111221743,"p":[{"k":5,"a":[0],"r":0,"m":0,"l":9,"q":[{"k":0,"a":[],"g":0,"f":6}]}]}</script></ek-bare>',
  "ek-comment":
    '<ek-comment><p>Ada<!-- c -->2</p><section><b></b><!-- c --><i>Ada</i></section><script type="application/earkeep+json">{"v":7,"c":4,"s":3168626577,"p":[{"k":0,"a":[0],"g":0,"f":0,"l":3},{"k":0,"a":[0],"g":0,"f":4},{"k":5,"a":[1],"r":0,"m":2,"q":[{"k":0,"a":[1],"g":0,"f":0}]}]}</script></ek-comment>',
  "ek-shapes":
    '<ek-shapes><dl><dt>a</dt><dd>Ada</dd><dt>b</dt></dl><script type="application/earkeep+json">{"v":7,"c":5,"s":2732887971,"p":[{"k":4,"a":[0],"r":0,"m":3,"y":[3826002220,3876335077],"i":[{"k":5,"r":0,"m":2,"q":[{"k":0,"a":[0],"g":0,"f":0},{"k":0,"a":[1],"g":0,"f":0}]},{"k":5,"r":2,"m":1,"q":[{"k":0,"a":[0],"g":0,"f":0}]}]}]}</script></ek-shapes>',
  "ek-tails":
    '<ek-tails><p>hi <b>a</b> tailhi <b>b</b> tail</p><script type="application/earkeep+json">{"v":7,"c":6,"s":767065071,"p":[{"k":4,"a":[0],"r":0,"m":2,"l":5,"y":[3826002220,3876335077],"i":[{"k":5,"r":0,"m":1,"l":5,"q":[{"k":0,"a":[0],"g":0,"f":0}]},{"k":5,"r":1,"f":5,"m":1,"l":5,"q":[{"k":0,"a":[0],"g":0,"f":0}]}]}]}</script></ek-tails>',
  "ek-collide":
    '<ek-collide><ul><li>k32728</li><li>k261234</li></ul><script type="application/earkeep+json">{"v":7,"c":7,"s":4210671330,"p":[{"k":4,"a":[0],"r":0,"m":2,"y":[2462319294,2462319294],"q":[{"k":0,"a":[0],"g":0,"f":0}]}]}</script></ek-collide>',
  "ek-markup":
    '<ek-markup><p>x<b>y</b>zw</p><script type="application/earkeep+json">{"v":7,"c":8,"s":1977099521,"p":[{"k":7,"a":[0],"r":0,"f":1,"m":1,"l":1}]}</script></ek-markup>',
  "ek-node":
    '<ek-node><p>x<i></i>w</p><script type="application/earkeep+json">{"v":7,"c":9,"s":1792545712,"p":[{"k":7,"a":[0],"r":0,"f":1,"m":1}]}</script></ek-node>',
  "ek-nul":
    '<ek-nul><p>a\uFFFDb</p><script type="application/earkeep+json">{"v":7,"c":10,"s":4111221743,"p":[{"k":0,"a":[0],"g":0,"f":0}]}</script></ek-nul>',
  "ek-later":
    '<ek-later><p>pre <b></b>Ada tail</p><script type="application/earkeep+json">{"v":7,"c":11,"s":1977099521,"p":[{"k":5,"a":[0],"r":0,"f":4,"m":1,"l":8,"q":[{"k":0,"a":[],"g":1,"f":0,"l":3}]}]}</script></ek-later>',
  "ek-deep":
    '<ek-deep><ul><li><b class="a">a</b></li><li><b class="b">b</b></li></ul><script type="application/earkeep+json">{"v":7,"c":12,"s":973369898,"p":[{"k":4,"a":[0],"r":0,"m":2,"y":[3826002220,3876335077],"q":[{"k":1,"a":[0,0]},{"k":0,"a":[0,0],"g":0,"f":0}]}]}</script></ek-deep>',
  "ek-midrepeat":
    '<ek-midrepeat><p>pre <b>a</b><b>b</b></p><script type="application/earkeep+json">{"v":7,"c":13,"s":767065071,"p":[{"k":5,"a":[0],"r":0,"f":4,"m":2,"q":[{"k":4,"a":[],"r":0,"m":2,"y":[3826002220,3876335077],"q":[{"k":0,"a":[0],"g":0,"f":0}]}]}]}</script></ek-midrepeat>',
  "ek-rootlist":
    '<ek-rootlist>ab<script type="application/earkeep+json">{"v":7,"c":14,"s":2166136261,"p":[{"k":0,"a":[],"g":0,"f":0,"l":1},{"k":0,"a":[],"g":0,"f":1}]}</script></ek-rootlist>',
  "ek-rootrepeat":
    '<ek-rootrepeat><i>a</i><i>b</i><script type="application/earkeep+json">{"v":7,"c":15,"s":2541933443,"p":[{"k":5,"a":[],"r":0,"m":1,"q":[{"k":0,"a":[0],"g":0,"f":0}]},{"k":5,"a":[],"r":1,"m":1,"q":[{"k":0,"a":[0],"g":0,"f":0}]}]}</script></ek-rootrepeat>',
  "ek-cr":
    '<ek-cr><p>x\r\ny</p><script type="application/earkeep+json">{"v":7,"c":16,"s":4111221743,"p":[{"k":0,"a":[0],"g":0,"f":0}]}</script></ek-cr>',
  "ek-cell":
    '<ek-cell><table><tbody><tr><td><b>y</b>z</td></tr></tbody></table><script type="application/earkeep+json">{"v":7,"c":17,"s":2246715463,"p":[{"k":7,"a":[0,0,0,0],"r":0,"m":1,"l":1}]}</script></ek-cell>',
  "ek-rows":
    '<ek-rows><table><tbody><tr><td>Ada</td></tr></tbody></table><script type="application/earkeep+json">{"v":7,"c":18,"s":1377511017,"p":[{"k":7,"a":[0,0],"r":0,"m":1}]}</script></ek-rows>',
  "ek-bits":
    '<ek-bits><p>ab</p><script type="application/earkeep+json">{"v":7,"c":19,"s":4111221743,"p":[{"k":4,"a":[0],"r":0,"m":0,"l":2,"y":[3826002220,3876335077],"i":[{"k":5,"r":0,"m":0,"l":1,"q":[{"k":0,"a":[],"g":0,"f":0,"l":1}]},{"k":5,"r":0,"f":1,"m":0,"l":1,"q":[{"k":0,"a":[],"g":0,"f":0}]}]}]}</script></ek-bits>',
};

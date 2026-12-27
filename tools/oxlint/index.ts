import {
  defineRule,
  eslintCompatPlugin,
  type ESTree,
  type SourceCode,
} from "vite-plus/lint/plugins";

import upstream from "./anti-slop/index.ts";
import { noModuleMockingRule } from "./anti-slop/rules/no-module-mocking.ts";
import { resolveVariable } from "./anti-slop/shared/scope.ts";

function isVitePlusMock(sourceCode: SourceCode, node: ESTree.CallExpression): boolean {
  const callee = node.callee;

  if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return false;

  const method = callee.computed
    ? callee.property.type === "Literal"
      ? callee.property.value
      : null
    : callee.property.type === "Identifier"
      ? callee.property.name
      : null;

  if (method !== "mock" && method !== "doMock" && method !== "unstable_mockModule") return false;
  const variable = resolveVariable(sourceCode, callee.object);

  return (
    variable?.defs.some((definition) => {
      if (
        definition.type !== "ImportBinding" ||
        definition.parent?.type !== "ImportDeclaration" ||
        definition.parent.source.value !== "vite-plus/test" ||
        definition.node.type !== "ImportSpecifier"
      )
        return false;
      const imported = definition.node.imported;

      return (imported.type === "Identifier" ? imported.name : imported.value) === "vi";
    }) ?? false
  );
}

// Keep upstream bytes pristine. Vite+ re-exports Vitest's vi through its own test
// entry point, which upstream's framework-import recognition does not yet cover.
const compatibility = eslintCompatPlugin({
  meta: { name: "anti-slop" },
  rules: {
    "no-module-mocking": defineRule({
      ...noModuleMockingRule,
      createOnce(context) {
        const original =
          "createOnce" in noModuleMockingRule
            ? noModuleMockingRule.createOnce(context)
            : noModuleMockingRule.create(context);

        return {
          ...original,
          CallExpression(node) {
            original.CallExpression?.(node);

            if (isVitePlusMock(context.sourceCode, node))
              context.report({ node, messageId: "moduleMock" });
          },
        };
      },
    }),
  },
});

export default {
  ...upstream,
  rules: { ...upstream.rules, ...compatibility.rules },
};

import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { publicRoute } from '../../src/lib/server/policy';

// Pages and handlers found on disk. Importing tests must mock the server config, which policy.ts loads.
const root = 'src/routes';
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
export function exportedNames(source: string) {
  const names = new Set<string>();
  const file = ts.createSourceFile('route.ts', source, ts.ScriptTarget.Latest, true);
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const item of statement.exportClause.elements) names.add(item.name.text);
    } else if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      if (ts.isFunctionDeclaration(statement) && statement.name) names.add(statement.name.text);
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
    }
  }
  return names;
}
export function handlerMethods(source: string) {
  const names = exportedNames(source);
  return methods.filter(method => names.has(method) || names.has('fallback'));
}
const files = readdirSync(root, { recursive: true }).filter((file): file is string => typeof file === 'string');
export function pageFile(file: string, source: string) {
  return file.endsWith('+page.svelte')
    || /\+(?:page|layout)(?:\.server)?\.[tj]s$/.test(file) && exportedNames(source).has('load');
}
export function serverFile(file: string) { return /\+server\.[tj]s$/.test(file); }
export const pageRoutes = [...new Set(files.filter(file => /\+(?:page|layout)/.test(file) && pageFile(file, readFileSync(root + '/' + file, 'utf8')))
  .map(file => '/' + file.replace(/\/?\+[^/]+$/, '')).filter(route => !publicRoute(route)))];
export const routes = files.filter(serverFile).flatMap(file => {
  const route = '/' + file.replace(/\/?\+server\.[tj]s$/, '');
  return publicRoute(route) ? [] : handlerMethods(readFileSync(root + '/' + file, 'utf8')).map(method => ({ route, method }));
});

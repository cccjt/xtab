module.exports = {
  $schema: 'https://json.schemastore.org/prettierrc',
  trailingComma: 'all', // 在对象或数组最后一个元素后面是否加逗号
  printWidth: 140, // 每行代码长度
  tabWidth: 2, // 每个 tab 相当于多少个空格
  useTabs: false, // 是否使用 tab 缩进
  semi: false, // 声明结尾不使用分号
  singleQuote: true, // 使用单引号
  jsxSingleQuote: false, // jsx 文件中的引号单独设置
  bracketSameLine: false, // jsx 多行属性时尖括号是否另起一行
  quoteProps: 'as-needed', // 对象 key 按需加引号
  bracketSpacing: true, // 对象字面量大括号间使用空格
  arrowParens: 'always', // 箭头函数参数总是带括号
  insertPragma: false,
  requirePragma: false,
  proseWrap: 'never', // 不折行 Markdown 正文
  htmlWhitespaceSensitivity: 'strict',
  endOfLine: 'lf',
}

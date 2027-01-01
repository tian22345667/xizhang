/*!
 * 汐账 · 纯 JS 计算器模块（calc.js）
 * ---------------------------------------------------------------------------
 * 为记账界面提供：精确十进制四则运算、按键输入拼接、小票合计与金额格式化。
 *
 * 使用方式
 *   浏览器：<script src="calc.js"></script> 后使用 window.XiCalc
 *   Node  ：const XiCalc = require('./calc.js')
 *
 * 设计要点
 *   1. 零依赖；不使用 eval、不使用 Function 构造器；不使用可选链、空值合并、
 *      BigInt 字面量等较新语法，源码本身保持旧引擎可解析（仅通过 BigInt(...)
 *      函数调用使用 BigInt 运行时）。
 *   2. 四则运算全部用 BigInt 有理数（分子 / 分母）精确进行，只在最终结果处
 *      四舍五入到分，因此 0.1+0.2、1.005+0、2.675、100÷3 等不受二进制浮点误差影响。
 *   3. 舍入规则：四舍五入到 2 位小数，恰好一半时远离零（half away from zero），
 *      负数对称（-1.005 → -1.01）。
 *   4. 若运行环境没有 BigInt（极老 WebView），evaluate 会安全返回
 *      reason='unavailable'；纯字符串 API（append / normalize / hasOperator / format）
 *      不受影响。
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module && module.exports) {
    // Node / CommonJS
    module.exports = factory();
  } else {
    // 浏览器：挂到 window.XiCalc
    root.XiCalc = factory();
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* ================================ 常量 ================================ */

  var MAX_LEN = 80;          // 原表达式最大长度（按字符计，超长返回 too-long）
  var MAX_INT_DIGITS = 9;    // 单个数字整数部分最多 9 位（忽略前导零）
  var MAX_FRAC_DIGITS = 4;   // 单个数字小数部分最多 4 位
  var MAX_SAFE_CENTS = 9007199254740991; // 结果「分」须能由 Number 精确表示（2^53 - 1）

  // 规范运算符：'+'、'−'（U+2212 排版减号）、'×'、'÷'
  var OP_PLUS = '+';
  var OP_MINUS = '−';
  var OP_TIMES = '×';
  var OP_DIV = '÷';

  // 输入键 → 规范运算符（ASCII '-' '*' '/' 都统一成排版符号）
  var OP_ALIASES = {
    '+': OP_PLUS,
    '−': OP_MINUS,
    '-': OP_MINUS,
    '×': OP_TIMES,
    '*': OP_TIMES,
    '÷': OP_DIV,
    '/': OP_DIV
  };

  // BigInt 常量：只通过 BigInt(...) 调用创建，不写“数字后跟 n”的字面量，
  // 这样旧引擎也能解析本文件（运行时没有 BigInt 时 evaluate 返回 unavailable）。
  var HAS_BIGINT = typeof BigInt === 'function';
  var B0 = HAS_BIGINT ? BigInt(0) : null;
  var B1 = HAS_BIGINT ? BigInt(1) : null;
  var B2 = HAS_BIGINT ? BigInt(2) : null;
  var B100 = HAS_BIGINT ? BigInt(100) : null;
  var B_SAFE = HAS_BIGINT ? BigInt(MAX_SAFE_CENTS) : null;
  var B_SAFE_NEG = HAS_BIGINT ? -B_SAFE : null;
  var POW10 = HAS_BIGINT
    ? [BigInt(1), BigInt(10), BigInt(100), BigInt(1000), BigInt(10000)]
    : null;

  /* ============================= 通用小工具 ============================= */

  // 统一失败结果结构
  function fail(reason) {
    return { ok: false, value: null, cents: null, reason: reason };
  }

  // 统一成功结果结构：cents 为整数分，value = cents / 100
  function success(cents) {
    return { ok: true, value: cents / 100, cents: cents, reason: '' };
  }

  // 把入参宽松地转成字符串：null / undefined 视为空串；对象转换抛错时向上抛，由调用方兜底
  function toText(value) {
    if (typeof value === 'string') return value;
    if (value === null || value === undefined) return '';
    return String(value);
  }

  // 永不抛异常的字符串转换（供纯字符串 API 使用）
  function toTextSafe(value) {
    try {
      return toText(value);
    } catch (err) {
      return '';
    }
  }

  function isDigitChar(ch) {
    return ch >= '0' && ch <= '9';
  }

  function isOperatorChar(ch) {
    return ch === OP_PLUS || ch === OP_MINUS || ch === OP_TIMES || ch === OP_DIV;
  }

  // 「任意写法」的运算符字符：除规范符号外，也兼容外部传入表达式里的 ASCII 别名
  function isAnyOperatorChar(ch) {
    return isOperatorChar(ch) || ch === '*' || ch === '/' || ch === '-';
  }

  // 解析 / 计算过程中主动抛出的「业务错误」，evaluate 捕获后转成失败结果
  function throwCalc(reason) {
    var err = new Error(reason);
    err.calcReason = reason;
    throw err;
  }

  /* ============================ 规范化 normalize ============================ */

  /**
   * 规范化表达式：* → ×、/ → ÷、ASCII - → −，并去掉所有空白与 ¥ ￥ 货币符号。
   */
  function normalize(expr) {
    var s = toTextSafe(expr);
    return s
      .replace(/[\s¥￥]/g, '')   // 去掉空白（含全角空格）与货币符号
      .replace(/\*/g, OP_TIMES)  // * → ×
      .replace(/\//g, OP_DIV)    // / → ÷
      .replace(/-/g, OP_MINUS);  // ASCII - → −
  }

  /* ============================ BigInt 有理数 ============================ */

  function bigAbs(x) {
    return x < B0 ? -x : x;
  }

  // 辗转相除法求最大公约数（入参均为非负 BigInt）
  function bigGcd(a, b) {
    while (b !== B0) {
      var t = a % b;
      a = b;
      b = t;
    }
    return a;
  }

  // 构造最简有理数 n / d（d 不能为 0，内部保证 d > 0）
  function makeRat(n, d) {
    if (d === B0) throwCalc('divide-by-zero');
    if (d < B0) {
      n = -n;
      d = -d;
    }
    if (n === B0) return { n: B0, d: B1 };
    var g = bigGcd(bigAbs(n), d);
    if (g !== B1) {
      n = n / g;
      d = d / g;
    }
    return { n: n, d: d };
  }

  function addRat(a, b) {
    return makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  function subRat(a, b) {
    return makeRat(a.n * b.d - b.n * a.d, a.d * b.d);
  }

  function mulRat(a, b) {
    return makeRat(a.n * b.n, a.d * b.d);
  }

  function divRat(a, b) {
    if (b.n === B0) throwCalc('divide-by-zero');
    return makeRat(a.n * b.d, a.d * b.n);
  }

  /**
   * 把有理数四舍五入到「分」：
   *   cents = round_half_away_from_zero(n / d × 100)
   * BigInt 的 / 与 % 都向零截断，因此按余数绝对值是否达到除数的一半决定进位方向。
   */
  function roundToCents(rat) {
    if (rat.n === B0) return B0;
    var scaled = rat.n * B100;
    var q = scaled / rat.d;
    var r = scaled % rat.d;
    if (r !== B0) {
      var absR = r < B0 ? -r : r;
      if (absR * B2 >= rat.d) {
        // 余数恰好一半或超过一半 → 远离零进位
        q += scaled < B0 ? -B1 : B1;
      }
    }
    return q;
  }

  /* ================================ 解析器 ================================ */

  // 递归下降文法（优先级由文法层级决定，同级左结合）：
  //   expression := term (('+' | '−') term)*
  //   term       := unary (('×' | '÷') unary)*
  //   unary      := ('+' | '−') unary | primary
  //   primary    := number | '(' expression ')'
  // number 的格式与上限在 parseNumber 中检查。
  function Parser(source) {
    this.s = source;
    this.len = source.length;
    this.i = 0;
  }

  Parser.prototype.peek = function () {
    return this.i < this.len ? this.s.charAt(this.i) : '';
  };

  Parser.prototype.parseExpression = function () {
    var left = this.parseTerm();
    while (true) {
      var ch = this.peek();
      if (ch !== OP_PLUS && ch !== OP_MINUS) break;
      this.i++;
      var right = this.parseTerm();
      left = ch === OP_PLUS ? addRat(left, right) : subRat(left, right);
    }
    return left;
  };

  Parser.prototype.parseTerm = function () {
    var left = this.parseUnary();
    while (true) {
      var ch = this.peek();
      if (ch !== OP_TIMES && ch !== OP_DIV) break;
      this.i++;
      var right = this.parseUnary();
      left = ch === OP_TIMES ? mulRat(left, right) : divRat(left, right);
    }
    return left;
  };

  Parser.prototype.parseUnary = function () {
    var ch = this.peek();
    if (ch === OP_PLUS) {
      this.i++;
      return this.parseUnary();
    }
    if (ch === OP_MINUS) {
      this.i++;
      var v = this.parseUnary();
      return { n: -v.n, d: v.d }; // 最简分数取反仍是最简
    }
    return this.parsePrimary();
  };

  Parser.prototype.parsePrimary = function () {
    var ch = this.peek();
    if (ch === '') throwCalc('incomplete'); // 期待数字 / 括号，却已到结尾

    if (ch === '(') {
      this.i++;
      var v = this.parseExpression();
      var next = this.peek();
      if (next === ')') {
        this.i++;
        return v;
      }
      if (next === '') throwCalc('incomplete'); // 括号未闭合
      throwCalc('syntax');                      // 如 "()"、"(1+)" 等
    }

    if (ch === ')') throwCalc('syntax'); // 多余 / 空的右括号
    if (isDigitChar(ch) || ch === '.') return this.parseNumber();
    throwCalc('syntax'); // 非法字符，或运算符出现在期待数字的位置（如 1+×2）
  };

  // 读取一个数字 token，校验位数并转成有理数
  Parser.prototype.parseNumber = function () {
    var s = this.s;
    var len = this.len;
    var i = this.i;

    var intStart = i;
    while (i < len && isDigitChar(s.charAt(i))) i++;
    var intDigits = i - intStart;
    var intStr = s.slice(intStart, i);

    var hasDot = false;
    var fracStart = i;
    var fracDigits = 0;
    if (i < len && s.charAt(i) === '.') {
      hasDot = true;
      i++;
      fracStart = i;
      while (i < len && isDigitChar(s.charAt(i))) i++;
      fracDigits = i - fracStart;
      if (fracDigits === 0) {
        // 小数点后没有数字：位于末尾（如 "5."）视为还没输完；否则是格式错误
        if (i >= len) throwCalc('incomplete');
        throwCalc('syntax');
      }
    }

    if (intDigits === 0 && fracDigits === 0) throwCalc('syntax'); // 理论上不会到达

    var fracStr = hasDot ? s.slice(fracStart, fracStart + fracDigits) : '';

    // 位数限制：整数部分忽略前导零后最多 9 位；小数部分最多 4 位
    var sigInt = intStr.replace(/^0+/, '');
    if (sigInt.length > MAX_INT_DIGITS) throwCalc('syntax');
    if (fracDigits > MAX_FRAC_DIGITS) throwCalc('syntax');

    this.i = i;

    // 去掉所有前导零后构造 BigInt（此时有效数字最多 9 + 4 = 13 位）
    var digits = (sigInt + fracStr).replace(/^0+/, '');
    if (digits === '') return { n: B0, d: B1 };

    return makeRat(BigInt(digits), POW10[fracDigits]);
  };

  /* ============================== 求值 evaluate ============================== */

  /**
   * 精确求值。返回 { ok, value, cents, reason }。
   * 失败原因：empty / incomplete / syntax / divide-by-zero / too-long / unavailable。
   */
  function evaluate(expr) {
    try {
      return evaluateInner(expr);
    } catch (err) {
      // 只信任本模块显式标注的 reason；其余运行时异常一律归为 unavailable
      if (err && err.calcReason) return fail(err.calcReason);
      return fail('unavailable');
    }
  }

  function evaluateInner(expr) {
    var raw = toText(expr); // 对象转换抛错时由外层 catch 兜底为 unavailable

    // 1) 原表达式长度限制（先于规范化，空白、货币符号也计入长度）
    if (raw.length > MAX_LEN) return fail('too-long');

    // 2) 规范化；空串 / 纯空白 / 只有货币符号 → empty
    var source = normalize(raw);
    if (source === '') return fail('empty');

    // 3) 精确计算依赖 BigInt；环境不支持时安全降级
    if (!HAS_BIGINT) return fail('unavailable');

    // 4) 末尾仍是运算符（含单独的一元负号、5×− 等）→ 表达式不完整
    var last = source.charAt(source.length - 1);
    if (isOperatorChar(last)) return fail('incomplete');

    // 5) 递归下降解析并精确计算（解析错误以 calcReason 抛出）
    var parser = new Parser(source);
    var value = parser.parseExpression();

    // 6) 顶层还有剩余字符：多余的右括号、缺少运算符（如 2(3)）等 → syntax
    if (parser.i < parser.len) return fail('syntax');

    // 7) 最终一次性舍入到分；结果必须落在 Number 可安全表示的整数范围内，
    //    否则宁可明确报错，也不返回失真的金额（reason 归入 syntax）。
    var centsBig = roundToCents(value);
    if (centsBig > B_SAFE || centsBig < B_SAFE_NEG) return fail('syntax');

    return success(Number(centsBig));
  }

  /* ============================ 按键拼接 append ============================ */

  // 取表达式末尾「数字 token」（连续的数字与小数点）；没有则返回 null
  function trailingNumberToken(cur) {
    var i = cur.length;
    while (i > 0) {
      var ch = cur.charAt(i - 1);
      if (isDigitChar(ch) || ch === '.') i--;
      else break;
    }
    return i === cur.length ? null : cur.slice(i);
  }

  // 输入单个数字
  function appendDigit(cur, digit) {
    var last = cur.charAt(cur.length - 1);
    if (last === ')') return cur; // 右括号后不能紧贴数字

    var token = trailingNumberToken(cur);
    if (token !== null && /^0+$/.test(token)) {
      // 当前数字为 0（或外部传入的 00…）：新数字替换这个 0，避免拼出 000
      var replaced = cur.slice(0, cur.length - token.length) + digit;
      return replaced.length > MAX_LEN ? cur : replaced;
    }

    var next = cur + digit;
    return next.length > MAX_LEN ? cur : next;
  }

  // 输入小数点
  function appendDot(cur) {
    var last = cur.charAt(cur.length - 1);
    var token = trailingNumberToken(cur);

    if (last === ')') return cur; // 右括号后不能接小数点
    if (token !== null && token.indexOf('.') !== -1) return cur; // 当前数字已含小数点

    var suffix;
    if (cur === '' || last === '(' || isAnyOperatorChar(last)) {
      suffix = '0.'; // 空表达式 / 左括号后 / 运算符后补 "0."
    } else if (isDigitChar(last)) {
      suffix = '.';
    } else {
      return cur; // 其它非法结尾不处理
    }

    var next = cur + suffix;
    return next.length > MAX_LEN ? cur : next;
  }

  // 输入运算符（op 已规范为 + − × ÷）
  function appendOperator(cur, op) {
    var last = cur.charAt(cur.length - 1);
    var next;

    // 空表达式或左括号后：只接受一元负号（作为正负号使用）
    if (cur === '' || last === '(') {
      if (op !== OP_MINUS) return cur;
      next = cur + OP_MINUS;
      return next.length > MAX_LEN ? cur : next;
    }

    var base = cur;
    if (last === '.') {
      // 末尾是孤立的小数点：先去掉再追加运算符（5. 按 + → 5+）
      base = cur.slice(0, -1);
      if (base === '' || base.charAt(base.length - 1) === '(') {
        // 去掉小数点后回到空 / 左括号：仍只允许一元负号
        if (op !== OP_MINUS) return cur;
        return base + OP_MINUS; // 长度必然不超过原表达式
      }
      last = base.charAt(base.length - 1);
    } else if (last !== ')' && !isDigitChar(last) && !isAnyOperatorChar(last)) {
      return cur; // 其它非法结尾不追加
    }

    // 末尾是运算符：把末尾整段运算符替换为新运算符。
    //   5+ 按 × → 5×；5× 按 − → 5−；5* 按 / → 5÷（ASCII 别名也能识别为末尾运算符）
    //   5×−（乘号后带一元负号）按 × → 5×，按 + → 5+，避免拼出 5×× 这类非法串
    if (isAnyOperatorChar(last)) {
      var k = base.length;
      while (k > 0 && isAnyOperatorChar(base.charAt(k - 1))) k--;
      var prefix = base.slice(0, k);
      // 整段符号位于表达式开头或左括号后：属于一元正负号，只允许保持为 '−'
      if (prefix === '' || prefix.charAt(prefix.length - 1) === '(') {
        return base;
      }
      // 带二元运算符的符号串：用新运算符替换整段（长度不会超过原表达式）
      return prefix + op;
    }

    next = base + op;
    // 长度将要超过 80 → 原样返回（替换 / 去点场景已保证不会触发）
    return next.length > MAX_LEN ? cur : next;
  }

  /**
   * 模拟按下一个按键，返回新表达式字符串（不修改入参）。
   * key：'0'..'9'、'.'、'00'、'+'、'−'、'-'、'×'、'*'、'÷'、'/'、'back'、'AC'。
   * '=' 由界面处理；未知 key 原样返回。
   */
  function append(expr, key) {
    var cur = toTextSafe(expr);

    if (key === 'AC') return '';
    if (key === 'back') return cur.slice(0, -1);

    if (key === '00') {
      // "00" 等价于连续按两次 "0"：
      //   空 / 0 之后仍为 "0"（不产生前导 000）；5 → 500；12 → 1200；5. → 5.00
      return append(append(cur, '0'), '0');
    }

    if (key === '.') return appendDot(cur);

    if (typeof key === 'string' && key.length === 1 && isDigitChar(key)) {
      return appendDigit(cur, key);
    }

    if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(OP_ALIASES, key)) {
      return appendOperator(cur, OP_ALIASES[key]);
    }

    // '='、未知按键、非字符串 key：原样返回
    return cur;
  }

  /* ============================== 运算符判断 ============================== */

  /**
   * 是否含「二元运算符」：忽略一元正负号（开头 / 左括号后 / 另一个运算符后的符号）。
   * 例：'−5' → false；'6.5+18' → true；'5×2' → true；'−(1+2)' → true（括号内有二元 +）。
   */
  function hasOperator(expr) {
    var s = normalize(expr);
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === OP_TIMES || ch === OP_DIV) return true; // × ÷ 不可能是正负号
      if (ch === OP_PLUS || ch === OP_MINUS) {
        // 只有紧跟数字、小数点或右括号时才算二元运算符
        if (i > 0) {
          var prev = s.charAt(i - 1);
          if (isDigitChar(prev) || prev === '.' || prev === ')') return true;
        }
      }
    }
    return false;
  }

  /* ============================ 小票合计 receiptTotal ============================ */

  /**
   * 小票逐项合计：每项先各自四舍五入到分，再以整数分求和。
   * - 空字符串 / 纯空白 / 空货币符号项忽略（与 evaluate 的 empty 一致）；
   * - 任何非空项无效则整体失败，reason 取第一个无效项的原因；
   * - 全为空项 → ok=false、reason='empty'；
   * - 非数组入参按「没有有效项」处理，返回 empty，不抛异常。
   */
  function receiptTotal(exprs) {
    try {
      if (!Array.isArray(exprs)) return fail('empty');

      var total = B0;
      var count = 0;

      for (var i = 0; i < exprs.length; i++) {
        var res = evaluate(exprs[i]);
        if (!res.ok) {
          if (res.reason === 'empty') continue; // 空项忽略
          return fail(res.reason);             // 保留该项失败原因
        }
        total += BigInt(res.cents); // 用 BigInt 累加，避免多项求和产生浮点误差
        count++;
      }

      if (count === 0) return fail('empty');
      // 合计仍须是可被 Number 精确表示的安全整数分
      if (total > B_SAFE || total < B_SAFE_NEG) return fail('syntax');

      return success(Number(total));
    } catch (err) {
      if (err && err.calcReason) return fail(err.calcReason);
      return fail('unavailable');
    }
  }

  /* ============================== 金额格式化 format ============================== */

  // 十进制数字串 + 1（处理 9 → 0 的连续进位），不依赖 BigInt
  function incrementDigits(digits) {
    var arr = digits.split('');
    var i = arr.length - 1;
    while (i >= 0) {
      if (arr[i] === '9') {
        arr[i] = '0';
        i--;
      } else {
        arr[i] = String(Number(arr[i]) + 1);
        break;
      }
    }
    if (i < 0) arr.unshift('1');
    return arr.join('');
  }

  function repeatZero(count) {
    var out = '';
    for (var i = 0; i < count; i++) out += '0';
    return out;
  }

  /**
   * 格式化为两位小数的金额文本（不含货币符号、千分位逗号；负数带 ASCII '-'）。
   * 基于 Number 的最短十进制表示做 half-away-from-zero 舍入，避免 toFixed 的
   * 二进制误差（如 1.005 → "1.01"）。非数字 / 非有限数 → "0.00"。
   */
  function format(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '0.00';
    if (value === 0) return '0.00';

    var negative = value < 0;
    var text = String(Math.abs(value)); // 例如 "37.4"、"0.0001"、"1e-7"、"1e+21"

    // 拆出科学计数法指数
    var exp = 0;
    var ePos = text.search(/[eE]/);
    if (ePos !== -1) {
      exp = parseInt(text.slice(ePos + 1), 10);
      text = text.slice(0, ePos);
    }

    // 去掉小数点并记录小数位数：text = digits × 10^(-fracLen)
    var dotPos = text.indexOf('.');
    var fracLen = 0;
    if (dotPos !== -1) {
      fracLen = text.length - dotPos - 1;
      text = text.slice(0, dotPos) + text.slice(dotPos + 1);
    }

    // 目标：把 value × 100 四舍五入为整数分。
    // value × 100 = digits × 10^(exp - fracLen + 2)
    var shift = exp - fracLen + 2;
    var digits = text;
    var centsDigits;
    var roundUp = false;

    if (shift >= 0) {
      centsDigits = digits + repeatZero(shift);
    } else {
      var k = -shift;
      // 左侧补零，使被舍去部分恰好有 k 位（如 0.005 → "0005"，舍去 "5"）
      if (digits.length < k) digits = repeatZero(k - digits.length) + digits;
      centsDigits = digits.slice(0, digits.length - k) || '0';
      // 被舍去的第一位 ≥ 5 即远离零进位（恰好一半也进位）
      roundUp = digits.charAt(digits.length - k) >= '5';
    }
    if (roundUp) centsDigits = incrementDigits(centsDigits);

    centsDigits = centsDigits.replace(/^0+/, '');
    if (centsDigits === '') return '0.00'; // 舍入后为 0（同时避免出现 "-0.00"）

    while (centsDigits.length < 3) centsDigits = '0' + centsDigits;

    var yuan = centsDigits.slice(0, centsDigits.length - 2);
    var fen = centsDigits.slice(centsDigits.length - 2);
    return (negative ? '-' : '') + yuan + '.' + fen;
  }

  /* ================================ 导出 ================================ */

  return {
    MAX_LEN: MAX_LEN,
    evaluate: evaluate,
    append: append,
    hasOperator: hasOperator,
    normalize: normalize,
    receiptTotal: receiptTotal,
    format: format
  };
});

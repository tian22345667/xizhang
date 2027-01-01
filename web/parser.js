/* 汐账 · 支付文本解析（纯本地规则，不联网） */
(function (root) {
  'use strict';

  const EXPENSE_CATS = [
    { id: '餐饮', icon: '🍜' },
    { id: '交通', icon: '🚇' },
    { id: '购物', icon: '🛍️' },
    { id: '日用', icon: '🧻' },
    { id: '娱乐', icon: '🎮' },
    { id: '医疗', icon: '💊' },
    { id: '住房', icon: '🏠' },
    { id: '通讯', icon: '📱' },
    { id: '学习', icon: '📚' },
    { id: 'AI订阅', icon: '🤖' },
    { id: '人情', icon: '🧧' },
    { id: '其他', icon: '🐚' }
  ];
  const INCOME_CATS = [
    { id: '工资', icon: '💼' },
    { id: '奖金', icon: '🏅' },
    { id: '退款', icon: '↩️' },
    { id: '理财', icon: '📈' },
    { id: '红包', icon: '🧧' },
    { id: '其他收入', icon: '🐚' }
  ];

  // 二级分类（子分类）：每个大类下给几个常用子类，记账弹层里点选或自己填
  const EXPENSE_SUBCATS = {
    '餐饮': ['外卖', '堂食', '早餐', '午餐', '晚餐', '夜宵', '咖啡奶茶', '零食水果'],
    '交通': ['打车', '公交地铁', '火车', '加油', '停车', '共享单车'],
    '购物': ['衣服', '数码', '美妆', '家居', '其他'],
    '日用': ['纸品', '清洁', '厨具', '其他'],
    '娱乐': ['游戏', '视频会员', '音乐', '电影', '其他'],
    '医疗': ['买药', '挂号', '体检', '其他'],
    '住房': ['房租', '水电燃气', '物业', '其他'],
    '通讯': ['话费', '流量', '宽带', '其他'],
    '学习': ['课程', '书籍', '其他'],
    'AI订阅': ['DeepSeek', 'ChatGPT', 'Claude', 'Gemini', 'Kimi', '通义', '豆包', '其他'],
    '人情': ['红包', '礼物', '请客', '其他'],
    '其他': []
  };
  const INCOME_SUBCATS = {
    '工资': ['工资', '补贴', '加班费'],
    '奖金': ['奖金', '提成', '年终奖'],
    '退款': ['退款', '退货款'],
    '理财': ['利息', '基金', '股票', '分红'],
    '红包': ['红包', '礼金'],
    '其他收入': []
  };
  // 自动认子分类的规则：只认明确关键词，认不出就留空（让用户在弹层里点选/自己填），不瞎猜
  const AI_SUB_RULES = [
    ['DeepSeek', /deepseek|深度求索|深度搜索/i],
    ['ChatGPT', /chatgpt|openai|gpt[\s-]?(?:plus|pro|4o?|5|会员|订阅|额度|充值|api)?/i],
    ['Claude', /claude|anthropic/i],
    ['Gemini', /gemini|google\s*ai|谷歌\s*ai/i],
    ['Kimi', /kimi|moonshot/i],
    ['通义', /通义|千问|qwen/i],
    ['豆包', /豆包|doubao/i],
    ['文心', /文心|ernie/i],
    ['智谱', /智谱|glm/i],
    ['讯飞星火', /讯飞|星火/i],
    ['Copilot', /copilot/i],
    ['Midjourney', /midjourney/i],
    ['Cursor', /cursor/i],
    ['Perplexity', /perplexity/i],
    ['Sora', /sora/i]
  ];

  const EXPENSE_RULES = [
    ['医疗', /医院|药房|药店|药品|挂号|诊所|体检|医保|口腔|牙科|门诊|住院|健康|体检/],
    ['住房', /房租|租金|水费|电费|燃气|物业|家具|宜家|装修|维修|保洁|搬家|供暖/],
    ['通讯', /话费|流量|宽带|中国移动|中国联通|中国电信|移动通信|联通|电信营业厅/],
    ['学习', /书店|课程|培训|学费|考试|文具|网课|报名费|得到app|知识付费|图书馆/],
    ['AI订阅', /AI\s*订阅|AI\s*会员|AI\s*付费|人工智能|大模型|ChatGPT|OpenAI|GPT[\s-]?(?:Plus|Pro|会员|订阅|额度|充值)|Claude|Anthropic|Gemini|Google\s*AI|Copilot|DeepSeek|Kimi|Moonshot|通义|千问|文心|ERNIE|智谱|GLM|讯飞星火|Midjourney|Stable\s*Diffusion|Runway|ElevenLabs|Cursor|Perplexity|Sora|Chatbox|OpenRouter|API\s*(?:充值|调用|额度)|Token\s*充值/i],
    ['人情', /红包|礼金|份子|礼物|转账给|借给|人情|随礼|孝敬/],
    ['交通', /滴滴|打车|出行|地铁|公交|出租车|车费|停车|加油|充电桩|高铁|火车|12306|机票|航空|哈啰|共享单车|高德|顺风车|过路费|高速费/],
    ['娱乐', /电影|影城|游戏|steam|会员|视频|音乐|ktv|酒吧|剧本杀|密室|旅游|酒店|门票|景区|演出|爱奇艺|腾讯视频|优酷|网易云|b站|哔哩哔哩/],
    ['餐饮', /美团|饿了么|外卖|闪购|急送|骑手|餐厅|饭店|火锅|烧烤|小吃|咖啡|奶茶|茶饮|面包|蛋糕|麦当劳|肯德基|星巴克|瑞幸|蜜雪|海底捞|华莱士|沙县|酸菜鱼|麻辣烫|米线|米粉|便当|卤味|鸭脖|食堂|食品|水果|买菜|菜市场|早餐|午餐|晚餐|夜宵|快餐|寿司|烤肉|面馆|粉店|饮品|汤包|灌汤包|小笼包|小笼|包子|煎饺|水饺|饺子|蒸饺|生煎|馄饨|云吞|烧卖|烧麦|馒头|花卷|油条|豆浆|粥|早点|点心|盖饭|盖浇|炒饭|炒面|粉丝|炸鸡|汉堡|披萨|意面|串串|烤串|凉皮|肉夹馍|手抓饼|煎饼|肠粉|煲仔饭|黄焖鸡|麻辣香锅|烤鱼|小龙虾|拉面|刀削面|拌面|牛肉面|牛肉粉|汤面|烩面|米饭|甜品|糖水|零食|饮料|矿泉水|啤酒/],
    ['日用', /日用|纸巾|洗发|沐浴|牙膏|洗衣|卫生纸|超市|便利店|盒马|五金|杂货|快递|驿站/],
    ['购物', /淘宝|天猫|京东|拼多多|唯品会|抖音电商|抖音商城|商城|服装|鞋|数码|手机|电脑|耳机|苹果|小米|华为|优衣库|无印良品|商场|百货|美妆|化妆品/]
  ];
  const INCOME_RULES = [
    ['退款', /退款|退回|退货款/],
    ['工资', /工资|薪资|月薪/],
    ['奖金', /奖金|绩效|年终奖|提成/],
    ['红包', /红包|压岁钱/],
    ['其他收入', /转账收款|收钱码收款|收款码收款|二维码收款|转账到账|收款到余额宝|收款到余额|收款码到账/],
    ['理财', /理财|基金|利息|分红|收益|股票|债券/]
  ];

  function toHalf(input) {
    return String(input == null ? '' : input)
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, function (ch) {
        return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
      })
      .replace(/：/g, ':')
      .replace(/，/g, ',')
      .replace(/。/g, '.')
      .replace(/．/g, '.')
      .replace(/[－—–−]/g, '-')
      .replace(/￥/g, '¥')
      .replace(/％/g, '%')
      .replace(/\u3000/g, ' ')
      .replace(/\u00a0/g, ' ');
  }

  function normLines(text) {
    return toHalf(text)
      .split(/\r?\n/)
      .map(function (l) { return l.replace(/[ \t]+/g, ' ').trim(); })
      .filter(Boolean);
  }

  function pad2(n) { return String(n).padStart(2, '0'); }
  function isoDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function extractDate(text, now) {
    const compact = text.replace(/\s+/g, '');
    let year = null, month = null, day = null, time = null;
    let used = false;

    // 2026-12-18 / 2026年12月18日 / 2026/12/18 / 2026.12.18
    let m = compact.match(/(20\d{2})[年\-\/.](\d{1,2})[月\-\/.](\d{1,2})日?/);
    if (m) {
      year = Number(m[1]); month = Number(m[2]); day = Number(m[3]);
      used = true;
      const after = compact.slice(m.index + m[0].length, m.index + m[0].length + 16);
      const tm = after.match(/^(\d{1,2})[:时](\d{1,2})/);
      if (tm) time = [Number(tm[1]), Number(tm[2])];
    }
    if (!used) {
      // 12月18日
      m = compact.match(/(\d{1,2})月(\d{1,2})日/);
      if (m) {
        month = Number(m[1]); day = Number(m[2]);
        year = now.getFullYear();
        // 如果月份明显在未来(超过当前月+1)，当作去年的账
        if (month > now.getMonth() + 2) year -= 1;
        used = true;
        const after = compact.slice(m.index + m[0].length, m.index + m[0].length + 16);
        const tm = after.match(/^(\d{1,2})[:时](\d{1,2})/);
        if (tm) time = [Number(tm[1]), Number(tm[2])];
      }
    }
    if (!used) {
      // 今天 / 昨天 / 前天
      let d = null;
      if (/前天/.test(compact)) { d = new Date(now); d.setDate(d.getDate() - 2); }
      else if (/昨天/.test(compact)) { d = new Date(now); d.setDate(d.getDate() - 1); }
      else if (/今天/.test(compact)) { d = new Date(now); }
      if (d) {
        year = d.getFullYear(); month = d.getMonth() + 1; day = d.getDate(); used = true;
      }
    }
    if (!used) {
      year = now.getFullYear(); month = now.getMonth() + 1; day = now.getDate();
    }
    // 校验并修正不合法日期
    if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2099)) {
      const d = new Date(now);
      year = d.getFullYear(); month = d.getMonth() + 1; day = d.getDate();
    }
    if (!time) {
      // 全局找时间；排除掉日期本体
      const cleaned = compact.replace(/20\d{2}[年\-\/.]\d{1,2}[月\-\/.]\d{1,2}日?/g, ' ');
      const tmatch = cleaned.match(/(?:^|[^0-9])([01]?\d|2[0-3])[:时]([0-5]\d)(?::[0-5]\d)?/);
      if (tmatch) time = [Number(tmatch[1]), Number(tmatch[2])];
    }
    if (!time) time = [now.getHours(), now.getMinutes()];
    if (!(time[0] >= 0 && time[0] <= 23)) time[0] = 0;
    if (!(time[1] >= 0 && time[1] <= 59)) time[1] = 0;
    // 校验真实存在（如 2 月 30 日回退到今天）
    const check = new Date(year, month - 1, day);
    if (check.getMonth() !== month - 1) {
      const d = new Date(now);
      year = d.getFullYear(); month = d.getMonth() + 1; day = d.getDate();
    }
    return {
      date: year + '-' + pad2(month) + '-' + pad2(day),
      time: pad2(time[0]) + ':' + pad2(time[1])
    };
  }

  function parseNumber(s) {
    if (s == null) return NaN;
    return parseFloat(String(s).replace(/,/g, ''));
  }

  function extractAmount(lines) {
    const candidates = [];
    function add(amount, score, sign, source) {
      if (!isFinite(amount) || amount <= 0 || amount > 1e9) return;
      if (score < 0) return; // 纯促销行（「3元3件」「送1元购机会」）不算金额
      // 跳过明显像年份/日期/电话的纯整数
      if (Math.abs(amount - Math.round(amount)) < 1e-9 && amount >= 1900 && amount <= 2100) return;
      if (source === 'fallback-int' && amount > 1e6) return;
      candidates.push({ amount: Math.abs(amount), score: score, sign: sign || '', source: source });
    }
    const skipLineRe = /订单号|商户单号|交易单号|转账单号|流水号|编号|验证码|手机号|电话|卡号|尾号|积分|可用额度|信用额度|银行卡|账户余额|可用余额/;
    const lowCtxRe = /余额|原价|优惠|减免|折扣|立减|节省|省了|红包|抵扣|手续费|可用|额度|积分|返现|可抵|淘金币|元购|元\d+件|抽奖|可抽|领取|再下|换一换|满减|券后/;
    const hiCtxRe = /实付|付款|支付|消费|交易|合计|总计|退款|到账|收款/;

    lines.forEach(function (line, idx) {
      const rawLine = toHalf(line);
      const lineNoSpaces = rawLine.replace(/\s+/g, '');
      // 银行短信常把"尾号/卡号"和金额写在同一行，有金额时不能整行当订单行跳过
      const hasMoneyInLine = /[¥￥]\s*\d|\d+\.\d{1,2}\s*元|人民币\s*\d|\d+\s*元/.test(lineNoSpaces);
      const isIdLine = skipLineRe.test(lineNoSpaces) && !hasMoneyInLine;
      const isLow = lowCtxRe.test(lineNoSpaces);
      const isHi = hiCtxRe.test(lineNoSpaces);
      // 下单成功页/促销行的「3元3件」「送1元购机会」「可抵3元」不是实付金额：大幅降权（整行不跳过，
      // 因为 OCR 有时把整页并成一行，「使用密码 ¥15.00 … 换一换」会挤在同一行）
      const isPromo = /元\d+件|元购|购机会|送\d+元|可抵|抵扣|淘金币|下单领福利|抽奖|可抽|满\d+减|券后|换一换|领取使用/.test(lineNoSpaces);

      // 1) 标签金额（最可靠）；「使用密码 ¥20.71」是收银台应付金额（淘宝闪购收银台页）
      if (!isIdLine) {
        const labelRe = /(使用密码|立即支付|确认付款|实付金额|付款金额|支付金额|交易金额|订单实付|订单金额|退款金额|到账金额|收款金额|实付|合计|总计|金额)\s*:?\s*([-+]?)\s*[¥]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/;
        const lm = rawLine.match(labelRe);
        if (lm) {
          let score = /实付|付款|支付|交易|退款|到账|合计|总计|使用密码|立即支付|确认付款/.test(lm[1]) ? 135 : 115;
          if (isLow) score -= 35;
          add(parseNumber(lm[3]), score, lm[2], 'label');
        }
      }
      // 1b) 「合计 / 总计 / 应付」行：金额可能和「已优惠」写在同一行（「合计 已优惠 ¥2.90 ¥33.36」），
      //     取最后一个非折扣金额；否则「使用密码 ¥30.26」或促销数字会抢走（2026-12-22 淘宝闪购+微信支付）
      if (!isIdLine && /合计|总计|应付/.test(lineNoSpaces)
          && !/(优惠|折扣|立减|减免|满减|红包|券|抵扣|节省|共省|已省)\s*(合计|总额|金额|总计)/.test(lineNoSpaces)) {
        const nums = [];
        let tm;
        const totRe = /[¥￥]\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*元|([0-9][0-9,]*\.[0-9]{1,2})/g;
        while ((tm = totRe.exec(rawLine))) {
          const val = parseNumber(tm[1] || tm[2] || tm[3]);
          const before = rawLine.slice(Math.max(0, tm.index - 8), tm.index).replace(/[¥￥*\s,，]/g, '');
          if (/(优惠|立减|满减|抵扣|红包|折扣|减免|节省|共省|已省|券|减)$/.test(before)) continue;
          nums.push(val);
        }
        if (nums.length) add(nums[nums.length - 1], 140, '', 'total');
      }
      if (!isIdLine) {
        // 2) 带 ¥ 的金额（OCR 常把 ¥ 认成 # 或 Y）
        const curRe = /([-+]?)\s*[¥￥#Y]\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/g;
        let cm;
        while ((cm = curRe.exec(rawLine))) {
          let score = 100;
          if (isLow) score -= 45;
          if (isPromo) score -= 60;
          if (isHi) score += 18;
          const rest = rawLine.replace(cm[0], '').replace(/[\s¥￥#Y:：,.\-+]/g, '');
          if (rest.length <= 3) score += 16; // 金额单独占一行
          add(parseNumber(cm[2]), score, cm[1], 'currency');
        }
      }
      if (!isIdLine) {
        // 3) “35.50元”
        const yuanRe = /([-+]?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*元/g;
        let ym;
        while ((ym = yuanRe.exec(rawLine))) {
          let score = 92;
          if (isLow) score -= 35;
          if (isPromo) score -= 60;
          if (isHi) score += 14;
          add(parseNumber(ym[2]), score, ym[1], 'yuan');
        }
      }
      // 4) 纯金额行（截图里最常见：35.50 / -35.50）
      const pureM = rawLine.replace(/\s+/g, '').match(/^([-+]?)([0-9][0-9,]*(?:\.[0-9]{1,2})?)$/);
      if (pureM && !isIdLine) {
        const val = parseNumber(pureM[2]);
        const hasDec = /\./.test(pureM[2]);
        if (val > 0 && val < 1900 || val > 2100) {
          let score = hasDec ? 102 : 62;
          const around = [lines[idx - 1] || '', lines[idx + 1] || '', lines[idx - 2] || ''].join(' ');
          if (/支付|付款|收款|消费|金额|实付|合计|成功/.test(toHalf(around))) score += 25;
          if (isHi || isLow) score += 0;
          if (hasDec) score += 6;
          add(val, score, pureM[1], hasDec ? 'standalone' : 'fallback-int');
        }
      }
      // 5) 无币种符号的小数（如 OCR 把 ¥ 识别丢了）
      if (!isIdLine) {
        const decRe = /([-+]?)([0-9][0-9,]*\.[0-9]{1,2})(?![0-9])/g;
        let dm;
        while ((dm = decRe.exec(rawLine))) {
          const val = parseNumber(dm[2]);
          if (val <= 0) continue;
          let score = 52;
          if (isLow) score -= 35;
          if (isPromo) score -= 60;
          if (isHi) score += 16;
          if (/成功|支付|付款|消费|收款/.test(lineNoSpaces)) score += 10;
          add(val, score, dm[1], 'bare-decimal');
        }
      }
    });

    if (!candidates.length) return { amount: null, sign: '', found: false };
    // 取最高分；同分取先出现的（支付成功页通常主金额在上方）
    let best = candidates[0];
    for (const c of candidates) {
      if (c.score > best.score) best = c;
    }
    return { amount: Math.round(best.amount * 100) / 100, sign: best.sign, found: true, source: best.source };
  }

  function cleanMerchant(v) {
    if (!v) return '';
    let s = toHalf(v).trim()
      .replace(/^[:：\-\s]+/, '')
      .replace(/\s+/g, ' ');
    // 去掉中文之间因 OCR 产生的空格
    for (let k = 0; k < 3; k++) s = s.replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1');
    // 单行短信里商户后面常跟日期/时间，切掉
    s = s.replace(/\s*20\d{2}[\-\/.]\d{1,2}[\-\/.]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?.*$/, '');
    s = s.replace(/\s*\d{1,2}:\d{2}(?::\d{2})?.*$/, '');
    s = s.replace(/[，,。.;；]+$/, '').trim();
    if (s.length > 28) s = s.slice(0, 28);
    return s;
  }

  // 淘宝闪购「下单成功」页/促销活动里的营销、订单、推荐文案不是商户名
  // （2026-12-21：15:54 的「3元3件 下单成功 送你1元购机会 领取使用」把「送你1元购机会」当成了商户）
  const JUNK_TEXT_RE = /淘金币|可抵扣|可抵|下单领福利|领福利|确认收货|再来一单|逛逛好物|急送|保障中|商家已接单|骑手|下单成功|查看订单|去商城逛逛|订单报销|去报销|最高全额报|分享商品|再买一单|申请退款|订单编号|交易快照|订单备注|联系商家|抖音支付|本单使用免密|领\d*积分|最快后天送达|现在付款|实付价|优惠合计|已共减|积分|抵扣|送你|购机会|领取使用|元购|元\d+件|换一换|再下[\d.]+元|可抽奖|抽奖|天天红包|猜你喜欢|猜你想|为你推荐|包邮|已售|月销|好评|加入购物车|立即购买|去领取|满\d+减|券后|顺手买|餐具|官方立减|立减|优惠价|百亿补贴|假一赔十|破损包退|淘工厂|回来自|去购买|店铺推荐|加入购物车|购物车|返回商家|回首页|去首页|首页|关闭|查看详情|已自动记账|已自动记好一笔|从支付文本识别|删除这笔|打包中|待发货|待收货|已发货/;

  function isNoiseMerchantValue(s) {
    if (!s) return true;
    const t = s.replace(/\s+/g, '');
    if (t.length < 2) return true;
    if (/^(全称|名称|方|人|商户|收方|付方)$/.test(t)) return true;
    // 支付成功页的按钮/状态文案（「返回商家」「回首页」…）；「商户 / 来源」这种标签行会被切成「/ 来源」
    if (/^(?:[\/\\／]?\s*来源|返回商家|回首页|去首页|首页|关闭|查看详情|已自动记账|已自动记好一笔)$/.test(t)) return true;
    if (isCardOrAccountLine(t)) return true;
    // 淘宝闪购「下单成功」页的营销/订单文案（淘金币、急送保障、查看订单 …）
    if (JUNK_TEXT_RE.test(t)) return true;
    if (/^(已完成|已支付|已收款|支付成功|付款成功|交易成功|收款成功|下单成功|订单提交成功|已下单|订单已提交|备餐中|商家备餐中|已接单|商家已接单|骑手已接单|待接单|待取餐|配送中|预计送达|查看订单|再来一单|去支付|当前状态|支付方式|付款方式|交易方式|立即支付|确认付款|查看详情|返回商家|回首页|去首页|首页|关闭|已自动记账|已自动记好一笔|全部账单|账单详情|联系商家|发起群聊|添加到群聊|微信支付|支付宝|云闪付|人民币|零钱|零钱通|零钱余额|余额|银行卡|信用卡|储蓄卡|花呗|余额宝|转入|转出|资金已存入零钱|已存入零钱|七日年化|小金库|再添一笔)$/.test(t)) return true;
    if (/^\d+([.\-\/年月日:：\s]*\d*)*$/.test(t)) return true;
    if (/^[¥￥$+\-]?[0-9,]+(\.[0-9]+)?元?$/.test(t)) return true;
    if (new RegExp(skipLineReSrc).test(t) && !/店|公司|超市|餐厅|中心/.test(t)) return true;
    if (/成功|失败|处理中|请稍候|等待确认/.test(t) && t.length <= 8) return true;
    return false;
  }
  const skipLineReSrc = '订单号|商户单号|交易单号|转账单号|流水号|编号|验证码|手机号|卡号|尾号|交易时间|支付时间|付款时间|创建时间|付款金额|支付金额|商品说明|商品详情|支付奖励|领取积分';

  // 收银台 / 银行行不是商户：「账号 135******69」「工商银行储蓄卡(5811)」「1355**rxxr09」
  function isCardOrAccountLine(s) {
    if (/^(?:账号|账户|户名|卡号|尾号|开户行|银行|使用密码|支付密码|请输入|验证码|手机号|银行卡|储蓄卡|信用卡|借记卡|付款方式|支付方式)/.test(s)) return true;
    if (/[0-9A-Za-z*＊]{1,}[*＊]{2,}/.test(s) || /[*＊]{4,}/.test(s)) return true;
    if (/(?:储蓄卡|信用卡|借记卡|银行卡)/.test(s)) return true;
    if (/^银行|银行$/.test(s)) return true;
    // 数字很多的乱码行（OCR 读出来的卡号/账号片段，如 985会CE84）
    if ((s.match(/\d/g) || []).length >= 4 && (s.match(/[\u4e00-\u9fa5]/g) || []).length <= 1) return true;
    return false;
  }

  function extractMerchant(lines, type) {
    const labels = ['收款方全称', '收款方名称', '收款方', '收款人', '收款商户', '商户全称', '商户名称', '商户', '商家名称', '商家', '交易对方', '对方账户', '对方户名', '对方', '付款方全称', '付款方名称', '付款方', '付款人', '付款给', '转账给'];
    const labelLines = lines.slice();
    for (let i = 0; i < labelLines.length; i++) {
      const line = toHalf(labelLines[i]).trim();
      if (!line) continue;
      if (/订单号|商户单号|交易单号|转账单号|流水号|编号|验证码|备注/.test(line)) continue;
      // 「付款方式 / 支付方式」不是付款方，否则「付款方」标签会命中并产出「式支付宝」之类
      if (/^(付款|支付|交易|扣款|收款)方式/.test(line)) continue;
      for (const label of labels) {
        const pos = line.indexOf(label);
        if (pos < 0) continue;
        // 避免“付款方”命中“收款方”？不会；避免“商户”命中“商户单号”已在上方排除
        let after = line.slice(pos + label.length).replace(/^[:：\s]+/, '').trim();
        if (after && !/^(全称|名称)$/.test(after) && !isNoiseMerchantValue(after)) {
          const c = cleanMerchant(after);
          if (c) return c;
        }
        // 值在下一行
        for (let j = i + 1; j < Math.min(labelLines.length, i + 3); j++) {
          const nxt = toHalf(labelLines[j]).trim();
          if (!nxt) continue;
          if (isNoiseMerchantValue(nxt)) continue;
          // 如果下一行也是标签行，停止
          if (labels.some(function (l) { return nxt.indexOf(l) === 0; })) break;
          const c = cleanMerchant(nxt);
          if (c) return c;
        }
      }
    }
    // 句子里带出：向XX付款 / 在XX消费 / 付给XX / 转账给XX
    const joined = lines.join(' ');
    let m = joined.match(/(?:向|给)([\u4e00-\u9fa5A-Za-z0-9·&]{2,24}?)(?:付款|转账|支付)/);
    if (m && !/^(你|我|他|她|对方|商家|商户)$/.test(m[1])) return cleanMerchant(m[1]);
    m = joined.match(/在([\u4e00-\u9fa5A-Za-z0-9·&]{2,24}?)(?:消费|支付|付款)/);
    if (m) return cleanMerchant(m[1]);
    // 订单通知里的店名：「你的【XX】订单商家已接单」
    m = joined.match(/你的【([^】]{2,24})】/);
    if (m) return cleanMerchant(m[1]);

    // 兜底：挑一行像商户/商品名的
    const noiseRe = /^(微信支付|支付宝|支付成功|付款成功|交易成功|收款成功|收款到账|下单成功|订单提交成功|已下单|订单已提交|备餐中|商家备餐中|骑手已接单|商家已接单|已接单|待接单|待取餐|配送中|预计送达|查看订单|再来一单|去支付|返回商家|回首页|去首页|首页|关闭|查看详情|账单详情|全部账单|已全部展示|当前状态|支付方式|付款方式|交易方式|商品说明|商品详情|订单号|商户单号|交易单号|转账单号|创建时间|付款时间|支付时间|交易时间|到账时间|转账时间|收款时间|备注|完成|详情|服务|账单|收款方|付款方|交易对方|金额|实付|实付款|已付|合计|总计|已支付|已完成|已收款|展开|收起|更多|零钱|零钱通|零钱余额|余额|银行卡|信用卡|储蓄卡|余额宝|花呗|收款|付款|转账|成功|支付|已到账|人民币|元|转入|转出|资金已存入零钱|已存入零钱|七日年化|小金库|再添一笔)$/;
    const amountLineRe = /^(?:实付|实付款|已付|已付款|合计|总计|支付金额|付款金额|订单金额|商品金额|优惠后|优惠|原价|共减|立减)?\s*[¥￥]?\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?\s*元?$/;
    const dateRe = /20\d{2}[\-\/年.]\d{1,2}|(?:今天|昨天|前天)|\d{1,2}[:：]\d{2}/;
    const amountRe = /^[¥￥$+\-]?[0-9,]+(?:\.[0-9]{1,2})?$|^[¥￥$+\-]?[0-9,]+(?:\.[0-9]{1,2})?元$/;
    for (const raw of lines) {
      const s = toHalf(raw).trim();
      if (!s || s.length < 2 || s.length > 30) continue;
      // 「猜你喜欢 / 为你推荐」之后的都是推荐商品，不是商户（2026-12-22：推荐商品名被当成了商户）
      if (/猜你喜欢|猜你想|为你推荐|相关推荐|看了又看|店铺推荐|大家都在买/.test(s)) break;
      if (noiseRe.test(s) || amountRe.test(s) || amountLineRe.test(s) || dateRe.test(s)) continue;
      // 带价格的行是商品/促销（「超级旋货大 ¥65 | 95元超级吃货」），不是商户
      if (/[¥￥]\s*[0-9]/.test(s)) continue;
      if (isCardOrAccountLine(s)) continue;
      // OCR 状态栏残片（「15:10 @ … 5 会 3 .国」）/ 以标点开头的残片（「，可至」）不是商户
      if (/^\d{1,2}:\d{2}/.test(s)) continue;
      if (/^[，,。.、；;：:\s]/.test(s)) continue;
      if (/^(送至|配送至|收货地址|收货人|配送地址|备注|餐具|默认)/.test(s)) continue;
      // 淘宝闪购「下单成功」页的营销/订单文案不是商户（淘金币、急送保障、再来一单 …）
      if (JUNK_TEXT_RE.test(s)) continue;
      if (/^[\d\s\-+¥￥:：.,，。%]+$/.test(s)) continue;
      if (skipLineReSrc && new RegExp(skipLineReSrc).test(s)) continue;
      if (/支付成功|付款成功|交易成功|收款成功|收款到账|下单成功|订单提交成功|订单已提交|已下单|备餐|已接单|待接单|待取餐|配送中|预计送达|查看订单|再来一单|全部账单|当前状态|订单详情|账单详情/.test(s)) continue;
      if (/(?:实付|实付款|合计|总计|支付金额|付款金额)\s*[¥￥]?\s*[0-9]/.test(s)) continue;
      if (/^(支付方式|付款方式|交易方式|账单分类|支付时间|付款时间|交易时间|收款时间|交易状态|支付状态|收款方|付款方|商家名称|商户名称)[\s:：]/.test(s)) continue;
      // 收款/零钱页面上的余额与理财文案（「零钱通 七日年化0.84%」「给小金库再添一笔」等）
      if (/零钱余额|余额$|零钱通|七日年化|小金库|再添一笔|^转入$|^转出$|资金已存入|已存入零钱|已存入余额|收款时间|转账时间/.test(s)) continue;
      // 需要含中文或字母，且不要太像一句叙述
      if (!/[\u4e00-\u9fa5A-Za-z]{2,}/.test(s)) continue;
      if (/已|成功|当前|详情|说明|时间|方式|订单|备注/.test(s) && s.length > 8) continue;
      return cleanMerchant(s);
    }
    return type === 'income' ? '未命名收入' : '未命名支出';
  }

  function inferCategory(type, merchant, text) {
    // 促销/活动文案里的「天天红包」「淘金币」等不算分类依据（否则下单成功页会被判成「人情」）
    const hay = ((merchant || '') + ' ' + (text || '')).toLowerCase()
      .replace(/天天红包|红包雨|爆红包|红包再?减|超级红包|可爆涨|爆涨|淘金币|下单领福利|去领取|可抽奖|可抵扣/g, ' ');
    const rules = type === 'income' ? INCOME_RULES : EXPENSE_RULES;
    for (const r of rules) {
      if (r[1].test(hay)) return r[0];
    }
    return type === 'income' ? '其他收入' : '其他';
  }

  // 自动认二级分类：AI订阅按品牌认（DeepSeek/ChatGPT…）；餐饮按外卖/咖啡奶茶/早餐线索认；其余留空让用户选
  function inferSubcat(type, category, merchant, text) {
    const hay = ((merchant || '') + ' ' + (text || '')).toLowerCase();
    if (category === 'AI订阅' || category === '其他') {
      for (const r of AI_SUB_RULES) { if (r[1].test(hay)) return r[0]; }
      if (category === 'AI订阅') return '';
    }
    if (category === '餐饮') {
      if (/外卖|骑手|闪购|专送|急送|美团|饿了么|点餐|商家已接单|送达/.test(hay)) return '外卖';
      if (/咖啡|奶茶|瑞幸|星巴克|喜茶|奈雪|蜜雪|茶百道|古茗|霸王茶姬|库迪|manner|coco|一点点/i.test(hay)) return '咖啡奶茶';
      if (/早餐|早点|豆浆|油条|肠粉|煎饼|手抓饼|粥/.test(hay)) return '早餐';
      return '';
    }
    return '';
  }

  function extractNote(lines) {
    for (const raw of lines) {
      const s = toHalf(raw).trim();
      const m = s.match(/^(?:备注|商品说明|商品|摘要|付款说明)\s*[:：]?\s*(.{2,40})$/);
      if (m) {
        const v = cleanMerchant(m[1]);
        if (v && !isNoiseMerchantValue(v) && !/^(无|暂无|没有)$/.test(v)) return v;
      }
    }
    return '';
  }

  function parsePayment(input, options) {
    const opts = options || {};
    const now = opts.now || new Date();
    const raw = String(input == null ? '' : input);
    const lines = normLines(raw);
    const text = lines.join('\n');

    const dateInfo = extractDate(text || raw, now);
    const amt = extractAmount(lines);

    let type = 'expense';
    const compact = toHalf(text).replace(/\s+/g, '');
    // 订单详情页上的「申请退款」「7天无理由退货」是按钮/服务说明，不是这笔钱退回来了。
    // 否则抖音刚付完款的订单页会被判成「退款」收入。
    const refundCompact = compact.replace(/申请退款|申请退货|可申请退款|七天无理由退货|7天无理由退货/g, '');
    const refundLike = /退款|退回/.test(refundCompact);
    if (refundLike) {
      type = 'income';
    } else if (/(转账收款|转账到余额|收款到余额|收钱码收款|收款码收款|二维码收款|收款到账|收款成功|已收款|已收钱|收到.{0,6}转账|向你转账)/.test(compact)) {
      // 收款账单（如支付宝账单详情「商品说明 转账收款到余额宝」）：先于支出判断，
      // 否则「我的消费图鉴」「计入收支」这类页面文案会把收款误判成支出
      type = 'income';
    } else if (/(付款成功|支付成功|已支付|支出|扣款|消费|付款给|向.{1,14}付款|付款金额)/.test(compact)) {
      type = 'expense';
    } else if (/(到账|入账|收入|工资|奖金|报销|返现|收款(?!方|人|商户))/.test(compact)) {
      type = 'income';
    }
    if (amt.sign === '+' && !refundLike) type = 'income';
    if (amt.sign === '-' && !refundLike) type = 'expense';

    const merchant = extractMerchant(lines, type);
    const category = inferCategory(type, merchant, text);
    const note = extractNote(lines);

    return {
      type: type,
      amount: amt.found ? amt.amount : null,
      currency: 'CNY',
      category: category,
      merchant: merchant,
      date: dateInfo.date,
      time: dateInfo.time,
      note: note,
      rawText: text,
      amountFound: amt.found
    };
  }

  /* ————— 通知/后台自动记账过滤（只放行像“已完成的交易”的文本） ————— */
  const KNOWN_MERCHANTS = [
    '美团外卖','饿了么','滴滴出行','滴滴','高德打车','哈啰单车','蜜雪冰城','瑞幸咖啡','星巴克','麦当劳','肯德基',
    '海底捞','华莱士','沙县小吃','老乡鸡','喜茶','奈雪的茶','古茗','茶百道','霸王茶姬','库迪咖啡',
    '淘宝','天猫','京东','拼多多','唯品会','抖音商城','抖音电商','盒马','山姆','永辉超市','大润发','屈臣氏',
    '中国移动','中国联通','中国电信','国家电网','南方电网','12306','铁路12306','携程','去哪儿','飞猪',
    '腾讯视频','爱奇艺','优酷','哔哩哔哩','网易云音乐','QQ音乐','Steam','顺丰','中通快递','圆通快递','韵达快递','菜鸟驿站'
  ];

  function isPaymentNotification(text) {
    const t = toHalf(String(text == null ? '' : text)).replace(/\s+/g, ' ').trim();
    if (!t) return false;
    // 「点击查看详情 / 点击进入支付宝 / 点击领取积分」是通知里的固定引导语，不是营销；
    // 先去掉这些短语再判断营销，避免把真正的银行/支付宝动账通知误拦。
    const clickFree = t.replace(/点击(?:查看|进入|领取|了解|打开|参与|领)[^，。；;]*/g, '');
    const strongSuccess = /(已支付|支付成功|付款成功|成功付款|已付款|扣款成功|已扣款|自动扣款|代扣成功|已到账|到账成功|收款成功|已收款|退款成功|退款到账|已退回|转账成功|转出成功|收入人民币|支出人民币|消费人民币|取现人民币)/;
    // 验证码 / 安全提醒：只有同时出现明确的交易成功字样才放行（避免“验证码…支付35元”误记）
    if (/验证码|校验码|动态码|短信码|检验码|安全提醒|登录提醒|支付验证|短信验证/.test(t) && !strongSuccess.test(t)) return false;
    // 理财收益、余额提醒、账单提醒、广告营销：一律不放行
    if (/余额宝收益|收益发放|昨日收益|理财收益|基金分红|利息入账|累计收益/.test(t)) return false;
    const marketing = /满\s*\d+\s*减|立减|优惠券|红包雨|抽奖|最高可|最高立减|待领取|点击|戳我|活动|会员|额度|账单已出|还款提醒|请及时还款|即将到期|邀请你|返现/.test(clickFree);
    if (marketing && !/(已支付|支付成功|付款成功|成功付款|已付款|扣款成功|已扣款|自动扣款|代扣成功|已到账|收款到账|退款到账|实付|成功付款|的支出)/.test(t)) return false;
    if (/余额/.test(t) && !/(已支付|支付成功|付款成功|成功付款|已付款|扣款成功|已扣款|消费人民币|支出人民币|收入人民币|到账|收款|退款)/.test(t)) return false;
    const hasAmount = /(?:[¥￥]\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)|(?:\d+(?:\.\d{1,2})?\s*元)/.test(t);
    const action = /(已支付|支付成功|付款成功|成功付款|已付款|扣款成功|已扣款|自动扣款|代扣|消费(?:人民币)?\s*[¥￥]?\s*\d|支出(?:人民币)?\s*[¥￥]?\s*\d|付款(?:金额)?\s*[¥￥]?\s*\d|实付\s*[¥￥]?\s*\d|向[^，。；;]{1,24}支付\s*[¥￥]?\s*\d|[0-9][0-9,]*(?:\.[0-9]{1,2})?\s*元的?支出|收款成功|已收款|收款到账|向你转账|向你付款|转账成功|退款成功|退款到账|已退回|到账|入账|收入(?:人民币)?\s*[¥￥]?\s*\d|工资\s*[¥￥]?\s*\d)/;
    return hasAmount && action.test(t);
  }

  function parseNotification(text, options) {
    const raw = String(text == null ? '' : text);
    if (!isPaymentNotification(raw)) return null;
    const opts = Object.assign({}, options || {});
    const parsed = parsePayment(raw, opts);
    if (!parsed || parsed.amount == null || !(parsed.amount > 0)) return null;
    let merchant = String(parsed.merchant || '').trim();
    if (!merchant || /^未命名/.test(merchant) || merchant.length > 24 || /(尾号|账户|人民币|¥|元|银行)/.test(merchant)) {
      const half = toHalf(raw);
      let picked = '';
      for (let i = 0; i < KNOWN_MERCHANTS.length; i++) {
        const name = KNOWN_MERCHANTS[i];
        if (half.indexOf(name) >= 0 && name.length > picked.length) picked = name;
      }
      if (picked) merchant = picked;
      else if (parsed.type === 'income' && /退款|退回|退货款/.test(half)) merchant = '退款';
      else if (/(银行|信用卡|储蓄卡|借记卡)/.test(half)) merchant = parsed.type === 'expense' ? '银行卡消费' : '银行卡入账';
      else if (/(支付宝|余额宝)/.test(half)) merchant = parsed.type === 'expense' ? '支付宝消费' : '支付宝收款';
      else if (/(微信|零钱)/.test(half)) merchant = parsed.type === 'expense' ? '微信消费' : '微信收款';
      else merchant = parsed.type === 'expense' ? '其他支出' : '其他收入';
      parsed.category = inferCategory(parsed.type, merchant, raw);
    }
    parsed.merchant = merchant;
    return parsed;
  }

  const api = {
    EXPENSE_CATS: EXPENSE_CATS,
    INCOME_CATS: INCOME_CATS,
    EXPENSE_SUBCATS: EXPENSE_SUBCATS,
    INCOME_SUBCATS: INCOME_SUBCATS,
    parsePayment: parsePayment,
    parseNotification: parseNotification,
    isPaymentNotification: isPaymentNotification,
    inferCategory: inferCategory,
    inferSubcat: inferSubcat,
    toHalf: toHalf,
    extractDate: extractDate
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.XiParser = api;
})(typeof window !== 'undefined' ? window : globalThis);

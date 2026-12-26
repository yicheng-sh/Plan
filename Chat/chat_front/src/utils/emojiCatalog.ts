export type EmojiCategoryId =
  | 'smileys'
  | 'gestures'
  | 'hearts'
  | 'nature'
  | 'food'
  | 'objects';

export interface EmojiEntry {
  emoji: string;
  category: EmojiCategoryId;
  keywords: string;
}

export interface EmojiCategoryMeta {
  id: EmojiCategoryId;
  icon: string;
  labelKey: string;
}

const RECENT_EMOJIS_STORAGE_KEY = 'cipherchat_recent_emojis_v1';
const MAX_RECENT_EMOJIS = 16;

export const EMOJI_CATEGORIES: readonly EmojiCategoryMeta[] = [
  { id: 'smileys', icon: '😊', labelKey: 'emojiPicker.catSmileys' },
  { id: 'gestures', icon: '👋', labelKey: 'emojiPicker.catGestures' },
  { id: 'hearts', icon: '❤️', labelKey: 'emojiPicker.catHearts' },
  { id: 'nature', icon: '🐱', labelKey: 'emojiPicker.catNature' },
  { id: 'food', icon: '☕', labelKey: 'emojiPicker.catFood' },
  { id: 'objects', icon: '🎉', labelKey: 'emojiPicker.catObjects' }
];

export const EMOJI_CATALOG: readonly EmojiEntry[] = [
  // Smileys & Emotion (40)
  { emoji: '😀', category: 'smileys', keywords: 'grin smile happy 开心 笑 哈哈' },
  { emoji: '😄', category: 'smileys', keywords: 'laugh happy smile 大笑 开心 高兴' },
  { emoji: '😁', category: 'smileys', keywords: 'beam grin 露齿笑 嘻嘻' },
  { emoji: '😆', category: 'smileys', keywords: 'xd laugh 笑死 哈哈' },
  { emoji: '😅', category: 'smileys', keywords: 'sweat awkward 尴尬 汗 苦笑' },
  { emoji: '😂', category: 'smileys', keywords: 'joy tears lol 笑哭 喜极而泣' },
  { emoji: '🤣', category: 'smileys', keywords: 'rofl lol 笑翻 笑死' },
  { emoji: '😊', category: 'smileys', keywords: 'blush warm smile 微笑 开心 害羞' },
  { emoji: '😇', category: 'smileys', keywords: 'angel innocent 天使 乖巧' },
  { emoji: '🙂', category: 'smileys', keywords: 'slight smile 微笑 呵呵' },
  { emoji: '🙃', category: 'smileys', keywords: 'upside down 倒脸 无奈' },
  { emoji: '😉', category: 'smileys', keywords: 'wink 眨眼 调皮' },
  { emoji: '😌', category: 'smileys', keywords: 'relieved calm 舒心 安心' },
  { emoji: '😍', category: 'smileys', keywords: 'heart eyes love 花痴 喜欢 爱' },
  { emoji: '🥰', category: 'smileys', keywords: 'adore love hearts 喜爱 幸福 贴贴' },
  { emoji: '😘', category: 'smileys', keywords: 'kiss blow 飞吻 亲亲 么么哒' },
  { emoji: '😋', category: 'smileys', keywords: 'yum tasty 好吃 馋 吐舌' },
  { emoji: '😜', category: 'smileys', keywords: 'wink tongue playful 鬼脸 调皮' },
  { emoji: '🤪', category: 'smileys', keywords: 'zany crazy 搞怪 疯' },
  { emoji: '😎', category: 'smileys', keywords: 'cool sunglasses 酷 墨镜 大佬' },
  { emoji: '🤩', category: 'smileys', keywords: 'star struck wow 崇拜 星星眼 惊艳' },
  { emoji: '🥳', category: 'smileys', keywords: 'party celebrate 庆祝 派对 生日' },
  { emoji: '😏', category: 'smileys', keywords: 'smirk 坏笑 得意' },
  { emoji: '😒', category: 'smileys', keywords: 'unamused 无语 白眼' },
  { emoji: '😔', category: 'smileys', keywords: 'pensive sad 低落 难过 叹气' },
  { emoji: '😕', category: 'smileys', keywords: 'confused 困惑 迷茫' },
  { emoji: '🥺', category: 'smileys', keywords: 'pleading puppy 委屈 求求 可怜' },
  { emoji: '😢', category: 'smileys', keywords: 'cry tear Sad 哭 流泪 伤心' },
  { emoji: '😭', category: 'smileys', keywords: 'sob loud cry 大哭 暴风哭泣 泪奔' },
  { emoji: '😤', category: 'smileys', keywords: 'triumph huff 哼 生气 傲娇' },
  { emoji: '😡', category: 'smileys', keywords: 'angry rage 愤怒 生气 火大' },
  { emoji: '🤯', category: 'smileys', keywords: 'mind blown explode 头炸 震惊 崩溃' },
  { emoji: '😳', category: 'smileys', keywords: 'flushed shy 脸红 呆住 震惊' },
  { emoji: '😱', category: 'smileys', keywords: 'scream fear 惊恐 吓死 天哪' },
  { emoji: '🤔', category: 'smileys', keywords: 'think hmm 思考 想想 疑惑' },
  { emoji: '🫡', category: 'smileys', keywords: 'salute respect 敬礼 收到 遵命' },
  { emoji: '🤫', category: 'smileys', keywords: 'shush quiet secret 嘘 保密 安静' },
  { emoji: '🫠', category: 'smileys', keywords: 'melting 融化 裂开 社死' },
  { emoji: '😴', category: 'smileys', keywords: 'sleep zzz 睡觉 困 晚安' },
  { emoji: '😷', category: 'smileys', keywords: 'mask sick 口罩 生病' },

  // Gestures & People (32)
  { emoji: '👍', category: 'gestures', keywords: 'thumbs up like ok 点赞 好 棒 同意' },
  { emoji: '👎', category: 'gestures', keywords: 'thumbs down dislike 踩 不行 差' },
  { emoji: '👋', category: 'gestures', keywords: 'wave hello bye 挥手 你好 再见 嗨' },
  { emoji: '👏', category: 'gestures', keywords: 'clap bravo 鼓掌 厉害 啪啪' },
  { emoji: '🙌', category: 'gestures', keywords: 'raised hands hooray 欢呼 万岁 双手' },
  { emoji: '🤝', category: 'gestures', keywords: 'handshake deal 握手 合作 成交' },
  { emoji: '🙏', category: 'gestures', keywords: 'pray thanks please 感谢 拜托 双手合十 祈祷' },
  { emoji: '👌', category: 'gestures', keywords: 'ok perfect 没问题 好的 OK' },
  { emoji: '✌️', category: 'gestures', keywords: 'peace victory 耶 胜利 比耶' },
  { emoji: '🤞', category: 'gestures', keywords: 'crossed fingers luck 好运 祈愿' },
  { emoji: '🫶', category: 'gestures', keywords: 'heart hands love 比心 爱你' },
  { emoji: '💪', category: 'gestures', keywords: 'muscle strong 加油 强 肌肉 力量' },
  { emoji: '👀', category: 'gestures', keywords: 'eyes look 看看 围观 盯' },
  { emoji: '🧠', category: 'gestures', keywords: 'brain smart 脑子 聪明 思考' },
  { emoji: '🫂', category: 'gestures', keywords: 'hug comfort 拥护 抱抱 安慰' },
  { emoji: '🤦', category: 'gestures', keywords: 'facepalm 捂脸 无语 扶额' },
  { emoji: '🤷', category: 'gestures', keywords: 'shrug 摊手 不知道 无奈' },
  { emoji: '🙋', category: 'gestures', keywords: 'raise hand 举手 我来' },
  { emoji: '👊', category: 'gestures', keywords: 'fist bump 碰拳 加油 拳头' },
  { emoji: '✊', category: 'gestures', keywords: 'raised fist 握拳 坚持' },
  { emoji: '🤙', category: 'gestures', keywords: 'call me 电话 666 六' },
  { emoji: '👆', category: 'gestures', keywords: 'point up 上面 楼上' },
  { emoji: '👇', category: 'gestures', keywords: 'point down 下面 看这' },
  { emoji: '👈', category: 'gestures', keywords: 'point left 左边' },
  { emoji: '👉', category: 'gestures', keywords: 'point right 右边 这个' },
  { emoji: '✍️', category: 'gestures', keywords: 'write note 写字 记录 签字' },
  { emoji: '💅', category: 'gestures', keywords: 'nail polish 优雅 轻松 拿捏' },
  { emoji: '🤳', category: 'gestures', keywords: 'selfie phone 自拍 手机' },
  { emoji: '💃', category: 'gestures', keywords: 'dance woman 跳舞 开心' },
  { emoji: '🕺', category: 'gestures', keywords: 'dance man 跳舞 摇摆' },
  { emoji: '🧑‍💻', category: 'gestures', keywords: 'coder developer 程序员 写代码 工作' },
  { emoji: '🕵️', category: 'gestures', keywords: 'detective privacy 侦探 隐私 匿名' },

  // Hearts, Security & Symbols (32)
  { emoji: '❤️', category: 'hearts', keywords: 'red heart love 红心 爱心 爱 喜欢' },
  { emoji: '🧡', category: 'hearts', keywords: 'orange heart 橙心 温暖' },
  { emoji: '💛', category: 'hearts', keywords: 'yellow heart 黄心 友谊' },
  { emoji: '💚', category: 'hearts', keywords: 'green heart 绿心 安全 健康' },
  { emoji: '💙', category: 'hearts', keywords: 'blue heart 蓝心 信任' },
  { emoji: '💜', category: 'hearts', keywords: 'purple heart 紫心' },
  { emoji: '🤍', category: 'hearts', keywords: 'white heart 白心 纯洁' },
  { emoji: '🖤', category: 'hearts', keywords: 'black heart 黑心 酷' },
  { emoji: '💔', category: 'hearts', keywords: 'broken heart 心碎 伤心' },
  { emoji: '💖', category: 'hearts', keywords: 'sparkling heart 闪亮爱心 心动' },
  { emoji: '💘', category: 'hearts', keywords: 'arrow heart 一见钟情 丘比特' },
  { emoji: '💝', category: 'hearts', keywords: 'ribbon heart 礼物爱心 心意' },
  { emoji: '🔥', category: 'hearts', keywords: 'fire hot burn 火 热门 阅后即焚 燃' },
  { emoji: '✨', category: 'hearts', keywords: 'sparkles stars 闪耀 星星 亮晶晶 干净' },
  { emoji: '💯', category: 'hearts', keywords: '100 hundred perfect 满分 一百 完全同意' },
  { emoji: '⚡', category: 'hearts', keywords: 'zap lightning fast 闪电 快 能量' },
  { emoji: '💥', category: 'hearts', keywords: 'boom collision 爆炸 震撼' },
  { emoji: '💫', category: 'hearts', keywords: 'dizzy star 流星 眩晕' },
  { emoji: '🛡️', category: 'hearts', keywords: 'shield security e2ee 盾牌 安全 防护 加密' },
  { emoji: '🔒', category: 'hearts', keywords: 'lock encrypted 锁 加密 私密 安全' },
  { emoji: '🔑', category: 'hearts', keywords: 'key crypto 密钥 钥匙' },
  { emoji: '✅', category: 'hearts', keywords: 'check done 完成 正确 通过 勾' },
  { emoji: '❌', category: 'hearts', keywords: 'cross no 错误 取消 叉' },
  { emoji: '⚠️', category: 'hearts', keywords: 'warning alert 警告 注意' },
  { emoji: '❓', category: 'hearts', keywords: 'question 问号 疑问' },
  { emoji: '❗', category: 'hearts', keywords: 'exclamation 感叹号 重要' },
  { emoji: '💬', category: 'hearts', keywords: 'speech bubble chat 消息 聊天 对话' },
  { emoji: '💭', category: 'hearts', keywords: 'thought bubble 想法 思考' },
  { emoji: '🔔', category: 'hearts', keywords: 'bell notify 铃铛 提醒 通知' },
  { emoji: '🔕', category: 'hearts', keywords: 'mute bell 免打扰 静音' },
  { emoji: '📌', category: 'hearts', keywords: 'pin 置顶 图钉 标记' },
  { emoji: '🎯', category: 'hearts', keywords: 'target bullseye 目标 命中 精准' },

  // Animals & Nature (24)
  { emoji: '🐱', category: 'nature', keywords: 'cat kitty 猫 喵 咪' },
  { emoji: '🐶', category: 'nature', keywords: 'dog puppy 狗 汪 修勾' },
  { emoji: '🐰', category: 'nature', keywords: 'rabbit bunny 兔子 兔兔' },
  { emoji: '🦊', category: 'nature', keywords: 'fox 狐狸' },
  { emoji: '🐻', category: 'nature', keywords: 'bear 小熊 熊' },
  { emoji: '🐼', category: 'nature', keywords: 'panda 熊猫 国宝' },
  { emoji: '🐨', category: 'nature', keywords: 'koala 考拉' },
  { emoji: '🐯', category: 'nature', keywords: 'tiger 老虎' },
  { emoji: '🦁', category: 'nature', keywords: 'lion 狮子' },
  { emoji: '🐸', category: 'nature', keywords: 'frog 青蛙' },
  { emoji: '🐵', category: 'nature', keywords: 'monkey 猴子' },
  { emoji: '🐧', category: 'nature', keywords: 'penguin 企鹅' },
  { emoji: '🦉', category: 'nature', keywords: 'owl night 猫头鹰 熬夜' },
  { emoji: '🦋', category: 'nature', keywords: 'butterfly 蝴蝶' },
  { emoji: '🐢', category: 'nature', keywords: 'turtle slow 乌龟 慢' },
  { emoji: '🐳', category: 'nature', keywords: 'whale 鲸鱼' },
  { emoji: '🌸', category: 'nature', keywords: 'cherry blossom sakura 樱花 花' },
  { emoji: '🌹', category: 'nature', keywords: 'rose flower 玫瑰 送花' },
  { emoji: '🌻', category: 'nature', keywords: 'sunflower 向日葵 阳光' },
  { emoji: '🍀', category: 'nature', keywords: 'four leaf clover luck 四叶草 幸运' },
  { emoji: '🌙', category: 'nature', keywords: 'moon night 月亮 晚安 夜' },
  { emoji: '☀️', category: 'nature', keywords: 'sun sunny 太阳 晴天 早安' },
  { emoji: '🌈', category: 'nature', keywords: 'rainbow 彩虹' },
  { emoji: '❄️', category: 'nature', keywords: 'snowflake cold 雪花 冷 冬天' },

  // Food & Drink (24)
  { emoji: '☕', category: 'food', keywords: 'coffee tea 咖啡 喝茶 早安 提神' },
  { emoji: '🧋', category: 'food', keywords: 'bubble tea boba 奶茶 珍珠奶茶' },
  { emoji: '🍵', category: 'food', keywords: 'green tea 茶 绿茶 抹茶' },
  { emoji: '🍺', category: 'food', keywords: 'beer cheers 啤酒 干杯' },
  { emoji: '🍻', category: 'food', keywords: 'clinking beers cheers 干杯 聚餐 喝酒' },
  { emoji: '🍷', category: 'food', keywords: 'wine 红酒 葡萄酒' },
  { emoji: '🥂', category: 'food', keywords: 'champagne toast 香槟 敬酒 庆祝' },
  { emoji: '🍰', category: 'food', keywords: 'cake dessert 蛋糕 甜点' },
  { emoji: '🎂', category: 'food', keywords: 'birthday cake 生日蛋糕 生日快乐' },
  { emoji: '🍩', category: 'food', keywords: 'donut 甜甜圈' },
  { emoji: '🍪', category: 'food', keywords: 'cookie 饼干 曲奇' },
  { emoji: '🍫', category: 'food', keywords: 'chocolate 巧克力' },
  { emoji: '🍦', category: 'food', keywords: 'ice cream 冰淇淋 雪糕' },
  { emoji: '🍔', category: 'food', keywords: 'burger 汉堡 快餐' },
  { emoji: '🍟', category: 'food', keywords: 'fries 薯条' },
  { emoji: '🍕', category: 'food', keywords: 'pizza 披萨' },
  { emoji: '🍜', category: 'food', keywords: 'noodles ramen 面条 拉面 吃面' },
  { emoji: '🍣', category: 'food', keywords: 'sushi 寿司 日料' },
  { emoji: '🍲', category: 'food', keywords: 'hotpot stew 火锅 煲汤 吃饭' },
  { emoji: '🥟', category: 'food', keywords: 'dumpling 饺子 水饺' },
  { emoji: '🍎', category: 'food', keywords: 'apple 苹果 平平安安' },
  { emoji: '🍓', category: 'food', keywords: 'strawberry 草莓' },
  { emoji: '🍉', category: 'food', keywords: 'watermelon 西瓜 吃瓜' },
  { emoji: '🍑', category: 'food', keywords: 'peach 桃子 水蜜桃' },

  // Activities & Objects (32)
  { emoji: '🎉', category: 'objects', keywords: 'tada party celebrate 庆祝 撒花 恭喜 礼花' },
  { emoji: '🎊', category: 'objects', keywords: 'confetti 彩球 庆祝 喜庆' },
  { emoji: '🎁', category: 'objects', keywords: 'gift present 礼物 惊喜' },
  { emoji: '🎈', category: 'objects', keywords: 'balloon 气球 节日' },
  { emoji: '🏆', category: 'objects', keywords: 'trophy win champion 奖杯 冠军 第一 优秀' },
  { emoji: '🥇', category: 'objects', keywords: 'gold medal 金牌 第一名' },
  { emoji: '🚀', category: 'objects', keywords: 'rocket launch 火箭 起飞 上线 冲' },
  { emoji: '✈️', category: 'objects', keywords: 'airplane travel 飞机 旅行 出差' },
  { emoji: '💻', category: 'objects', keywords: 'laptop computer 电脑 笔记本 办公' },
  { emoji: '📱', category: 'objects', keywords: 'phone mobile 手机 消息' },
  { emoji: '⌨️', category: 'objects', keywords: 'keyboard 键盘 打字' },
  { emoji: '🎧', category: 'objects', keywords: 'headphones music 耳机 听歌 音乐' },
  { emoji: '📷', category: 'objects', keywords: 'camera photo 相机 拍照 照片' },
  { emoji: '🎬', category: 'objects', keywords: 'movie clapper 电影 视频' },
  { emoji: '🎮', category: 'objects', keywords: 'game controller 游戏 开黑 打游戏' },
  { emoji: '🎵', category: 'objects', keywords: 'music note 音符 音乐 歌' },
  { emoji: '📚', category: 'objects', keywords: 'books study 书 学习 读书' },
  { emoji: '📝', category: 'objects', keywords: 'memo note 备忘 笔记 文档' },
  { emoji: '📁', category: 'objects', keywords: 'folder file 文件夹 文件 资料' },
  { emoji: '📎', category: 'objects', keywords: 'paperclip attach 回形针 附件' },
  { emoji: '💡', category: 'objects', keywords: 'bulb idea 灵感 灯泡 点子' },
  { emoji: '🔍', category: 'objects', keywords: 'search magnify 搜索 查找 放大镜' },
  { emoji: '⏰', category: 'objects', keywords: 'alarm clock time 闹钟 时间 准时' },
  { emoji: '⏳', category: 'objects', keywords: 'hourglass countdown 沙漏 倒计时 等待' },
  { emoji: '💰', category: 'objects', keywords: 'money bag 钱 发财 红包' },
  { emoji: '💎', category: 'objects', keywords: 'gem diamond 钻石 珍贵 高级' },
  { emoji: '🧨', category: 'objects', keywords: 'firecracker 鞭炮 过年 喜庆' },
  { emoji: '🧧', category: 'objects', keywords: 'red envelope 红包 新年 大吉' },
  { emoji: '🏠', category: 'objects', keywords: 'home house 家 回家' },
  { emoji: '🛏️', category: 'objects', keywords: 'bed rest 床 休息 躺平' },
  { emoji: '🚗', category: 'objects', keywords: 'car drive 开车 出门 在路上' },
  { emoji: '🌟', category: 'objects', keywords: 'glowing star 明星 亮星 好评' }
];

export function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .slice(0, MAX_RECENT_EMOJIS);
  } catch {
    return [];
  }
}

export function recordRecentEmoji(emoji: string): string[] {
  const clean = emoji.trim();
  if (!clean) return loadRecentEmojis();
  const prev = loadRecentEmojis().filter((item) => item !== clean);
  const next = [clean, ...prev].slice(0, MAX_RECENT_EMOJIS);
  try {
    localStorage.setItem(RECENT_EMOJIS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors in private browsing
  }
  return next;
}

export function clearRecentEmojis(): void {
  try {
    localStorage.removeItem(RECENT_EMOJIS_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function searchEmojis(query: string): EmojiEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...EMOJI_CATALOG];
  return EMOJI_CATALOG.filter(
    (entry) => entry.emoji.includes(needle) || entry.keywords.toLowerCase().includes(needle)
  );
}

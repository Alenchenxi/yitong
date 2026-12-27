import type { AppInstance } from '../../app';
import { listCircles, createPost, editPost, hotKeywords, type Circle, type PostVo, type PeizhenInfo, type PostVotePayload } from '../../services/confession';
import { listReleaseTopics, type BoardVo, type SubBoardVo } from '../../services/board';
import { uploadImages, uploadImage, uploadVideo } from '../../services/upload';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';

const MAX_VIDEO_DURATION = 120; // P2-83 视频最长 120s（2 分钟内，与树洞发布一致），相册/拍摄统一以回调 duration 校验
const CAMERA_MAX_DURATION = 60; // 微信 chooseMedia 拍摄时长 API 上限 60s（< 2 分钟，天然满足）

interface TagItem {
  name: string;
  selected: boolean;
}

/** P0-31/P3 投票选项（本地 id 供 wx:key 稳定 diff；text 提交前 trim 校验；P3 支持选项图） */
interface VoteOptionItem {
  id: number;
  text: string;
  imagePath: string; // 本地待上传路径
  imageUrl: string; // 已上传 URL（编辑回填/上传后）
}

/** P0-30 版块选择器数据：分区 → 顶级版块（含子版块） */
interface BoardSection {
  id: string;
  name: string;
  intro: string | null;
  boards: BoardVo[];
}

/** P3 select-topic 页回传的版块选择（duoduo selectedTopicItemRelease 同口径） */
interface TopicSelection {
  groupId: string;
  groupName: string;
  topicId: string;
  topicName: string;
  topicIntro: string;
  subBoardId: string;
  subBoardName: string;
  subBoards: SubBoardVo[];
}

/** P0-30 陪诊结构化表单（编辑草稿回填 / 提交归一都用这个形状） */
interface PeizhenForm {
  hospital: string;
  visitDate: string;
  visitTime: string;
  department: string;
  reward: string;
}

/** P24-01 本地发帖草稿（wx.setStorage；替代服务端 DRAFT + 定时发布，不建服务端草稿） */
interface LocalPostDraft {
  version: 1;
  savedAt: number;
  selectedCircleId: string;
  selectedCircleName: string;
  content: string;
  images: string[];
  tags: string[];
  isAnonymous: boolean;
  video: { localPath: string; coverLocalPath: string; duration: number } | null;
  visibility: 'PUBLIC' | 'PRIVATE';
  allowComment: boolean;
  selectedTopicId: string;
  selectedTopicName: string;
  selectedTopicIntro: string;
  subBoards: SubBoardVo[];
  selectedSubBoardId: string;
  selectedSubBoardName: string;
  selectedBoardId: string;
  selectedBoardName: string;
  selectedGroupId: string;
  isPeizhen: boolean;
  peizhen: PeizhenForm;
  peizhenServices: string[];
  voteEnabled: boolean;
  voteTitle: string;
  voteOptions: Array<{ text: string; imagePath: string; imageUrl: string }>;
  voteMultiple: boolean;
  voteDays: string;
}

interface PageData {
  theme: 'light' | 'dark'; // P4 主题骨架：根节点 theme-{{theme}} 驱动 --color-* / --yt-* 变量
  themeColorName: string;
  themeColor: string;
  circles: Circle[];
  selectedCircleId: string;
  selectedCircleName: string;
  content: string;
  hasContent: boolean; // content.trim() 预计算（WXML 不支持 .trim()）
  images: string[]; // 本地路径（选中后/上传中）；编辑模式下可能混存已上传 URL
  originalImages: string[]; // R2 编辑模式：draft 回填的已上传 URL（身份标识，区分需上传的本地路径）
  uploading: boolean;
  submitting: boolean;
  showCirclePicker: boolean;
  tags: TagItem[]; // P0-09 标签（预设 + 选中态，WXML 不支持 indexOf 故预计算）
  tagCount: number; // 已选标签数
  isAnonymous: boolean; // P0-09 匿名/实名
  showAnonymousPublish: boolean; // 隐藏匿名发布入口
  showEmoji: boolean; // P0-09 表情面板
  emojis: string[];
  video: { localPath: string; coverLocalPath: string; duration: number } | null; // P0-09 视频（与图片互斥）
  keptVideoUrl: string; // CR-007 编辑模式：保留原视频（未替换则透传，修复编辑丢视频）
  keptVideoCover: string;
  editId: string; // P1-10 编辑模式：被编辑帖子 id（空=新建）
  societyId: string; // P25-W2 社团主页发帖：来源社团 id（空=普通发帖）
  visibility: 'PUBLIC' | 'PRIVATE'; // P1-11 可见性选择（P24-01：草稿改本地 Storage，服务端 DRAFT 入口移除）
  allowComment: boolean; // P3 开放评论（默认 true）
  hotKeywords: Array<{ text: string; business: boolean }>; // P3 热搜词条（DuoRelease hot-keyword-box；business=P21-04 商业词标记）
  // ===== P0-30/P3 版块/话题选择 =====
  boardSections: BoardSection[]; // 分区+版块树（进入时拉取；失败容错为空数组=选择器不可用）
  boardsLoaded: boolean; // 版块数据加载完成（空态文案区分）
  selectedTopicId: string; // 选中的顶级版块/话题 id
  selectedTopicName: string; // 选中的顶级版块/话题名
  selectedTopicIntro: string; // 版块介绍（选中后展示）
  subBoards: SubBoardVo[]; // 选中顶级版块的子版块列表（有则必须选子版块）
  selectedSubBoardId: string; // 选中子版块 id（无子版块时为空）
  selectedSubBoardName: string; // 选中子版块名
  selectedBoardId: string; // 最终提交的版块 id（子版块优先；必选）
  selectedBoardName: string; // 选中版块展示名（话题 › 子版块）
  selectedGroupId: string; // 选中版块所属分区（发帖自查判断闲置交易分区用）
  isPeizhen: boolean; // 选中版块为陪诊（展示结构化表单）
  // ===== P0-30 陪诊结构化表单 =====
  peizhen: PeizhenForm;
  peizhenServices: TagItem[]; // 需要的服务（多选 chips，数据驱动选中态）
  // ===== P0-31/P3 发起投票 =====
  voteEnabled: boolean; // 投票开关（匿名帖置灰并联动关闭）
  voteTitle: string; // 批2阶段5 投票主题（≤30 字，选填）
  voteOptions: VoteOptionItem[]; // 选项（带本地 id 供 wx:key；文案 2~6 项；P3 可带选项图）
  nextOptionId: number; // 本地选项 id 自增（保证 wx:key 唯一，增删稳定 diff）
  voteMultiple: boolean; // P3 可多选（false=单选 1 / true=多选 2）
  voteDays: string; // P3 投票有效期（天，1~30，必填；提交换算 expireAt）
  editHasVote: boolean; // 编辑模式：原帖已带投票（不可改，隐藏投票区块显示提示）
  // ===== 批2阶段5 版块选中自查弹窗（duoduo checkTipModal 时机）=====
  selfCheckVisible: boolean;
  selfCheckKind: '' | 'sale' | 'help';
  selfCheckTitle: string;
  selfCheckIntro: string;
  selfCheckTips: string[];
  selfCheckConfirmText: string;
  selfCheckCancelText: string;
  // ===== P18-2 版块介绍弹窗（duoduo topicPopup：每顶级版块首次选中一次，仅确定，5 秒自动关）=====
  topicIntroVisible: boolean;
  topicIntroTitle: string;
  topicIntroLines: string[]; // intro 按行在 TS 预计算（WXML 不支持 split 方法）
}

const MAX_IMAGES = 9;
const MAX_CONTENT = 2000;
const MAX_TAGS = 5;
// 预设标签（P2 运营化时迁到后台配置）
const PRESET_TAGS = ['表白', '暗恋', '单身', '求脱单', '情感', '吐槽', '求助', '日常', '征友', '回忆'];
const EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '🥰', '😘', '😋', '🤔',
  '😴', '😭', '😡', '🥺', '😎', '🤩', '🥳', '😔', '❤️', '💔',
  '💕', '🌹', '👍', '👎', '🙏', '💪', '🎉', '🎂', '🎁', '✨',
];

// ===== P0-30 常量（duoduo createPost 形态）=====
// 陪诊版块固定 ID（服务端 seed-boards 基线；前后端同 id）
const PEIZHEN_BOARD_ID = 'bd_qz_peizhen';
// 闲置交易分区固定 ID（发帖自查判断分区；服务端 seed 基线）
const XIANZHI_GROUP_ID = 'bg_xianzhi';
// 求助分区固定 ID（发帖自查判断分区；服务端 seed 基线）
const QIUZHU_GROUP_ID = 'bg_qiuzhu';
// 陪诊「需要的服务」可选项（与服务端 PEIZHEN_SERVICES 对齐）
const PEIZHEN_SERVICE_OPTIONS = ['挂号', '取药', '陪同问诊', '取报告', '接送'];
// 批2阶段5 发帖自查（原版 DuoRelease.checkTipModal 时机）：
// P18-2 起按逆向口径：首次选中某顶级版块弹「版块名 · 版块介绍」（intro；仅确定，5 秒自动关），
// 已读后每次选中按所属分区弹闲置/求助类自查；同分区子版块切换不重复弹；Storage 按顶级版块 id 记录已读
const SELF_CHECK_SEEN_KEY = 'yitong_board_selfcheck_seen';
// 版块介绍弹窗自动关闭时长（duoduo topicPopup time: 5s）
const TOPIC_INTRO_AUTO_CLOSE_MS = 5000;
const SALE_SELF_CHECK_TIPS = [
  '请务必填写真实完整商品信息',
  '请务必主动填写价格',
  '禁止标价高于商品原购入价以牟利',
  '禁止标价高于你在其他平台的标价',
  '禁止重复以及变相重复发闲置',
  '违反规则将受到不同程度的封禁',
];
const HELP_SELF_CHECK_TIPS = [
  '是否在公开网络上自行搜索过',
  '是否搜索过历史贴文',
  '是否尝试过不同的关键词组合',
];
// 上次所选版块记忆（Storage）：发帖人高频重复发同版块（陪诊/闲置），记忆省两次点击；首次用户须显式选择
const BOARD_MEMORY_KEY = 'yitong_post_board_memory';
// P24-01 本地草稿 Storage key 与自动保存防抖时长（12-23 拍板：草稿改本地，去服务端草稿+定时发布）
const LOCAL_DRAFT_KEY = 'yitong_post_draft_v1';
const DRAFT_AUTO_SAVE_MS = 600;
// 版块未选默认文案（P3 版块必选，duoduo 口径：请选择版块）
const BOARD_UNSELECTED_NAME = '请选择版块';
// P3 投票有效期（duoduo：最短 1 天，最长 30 天）
const VOTE_MIN_DAYS = 1;
const VOTE_MAX_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

// 就诊日期/时间格式（与服务端 DTO 同口径；picker 产出即此格式，提交前再校验）
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    circles: [],
    selectedCircleId: '',
    selectedCircleName: '选择分类',
    content: '',
    hasContent: false,
    images: [],
    originalImages: [],
    uploading: false,
    submitting: false,
    showCirclePicker: false,
    tags: PRESET_TAGS.map((name) => ({ name, selected: false })),
    tagCount: 0,
    isAnonymous: false,
    showAnonymousPublish: false,
    showEmoji: false,
    emojis: EMOJIS,
    video: null,
    keptVideoUrl: '',
    keptVideoCover: '',
    editId: '',
    societyId: '',
    visibility: 'PUBLIC',
    allowComment: true, // P3 开放评论（默认开放）
    hotKeywords: [],
    boardSections: [],
    boardsLoaded: false,
    selectedTopicId: '',
    selectedTopicName: '',
    selectedTopicIntro: '',
    subBoards: [],
    selectedSubBoardId: '',
    selectedSubBoardName: '',
    selectedBoardId: '',
    selectedBoardName: BOARD_UNSELECTED_NAME,
    selectedGroupId: '',
    isPeizhen: false,
    peizhen: { hospital: '', visitDate: '', visitTime: '', department: '', reward: '' },
    peizhenServices: PEIZHEN_SERVICE_OPTIONS.map((name) => ({ name, selected: false })),
    voteEnabled: false,
    voteTitle: '',
    voteOptions: [
      { id: 0, text: '', imagePath: '', imageUrl: '' },
      { id: 1, text: '', imagePath: '', imageUrl: '' },
    ],
    nextOptionId: 2,
    voteMultiple: false,
    voteDays: '',
    editHasVote: false,
    selfCheckVisible: false,
    selfCheckKind: '',
    selfCheckTitle: '',
    selfCheckIntro: '',
    selfCheckTips: [],
    selfCheckConfirmText: '',
    selfCheckCancelText: '',
    topicIntroVisible: false,
    topicIntroTitle: '',
    topicIntroLines: [],
  } as PageData,

  cursor: 0,
  themeUnsubscribe: null as (() => void) | null,
  topicIntroTimer: null as ReturnType<typeof setTimeout> | null,
  draftSaveTimer: null as ReturnType<typeof setTimeout> | null,
  draftSubmitted: false,

  async onLoad(options: { circleId?: string; editId?: string; boardId?: string; boardName?: string; societyId?: string }) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.draftSubmitted = false;
    let societyId = '';
    try {
      societyId = options.societyId ? decodeURIComponent(options.societyId) : '';
    } catch {
      societyId = options.societyId ?? '';
    }
    // P4 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    bindAnonymousContentVisibility(this, (enabled) => {
      this.updateAnonymousContentVisibility(enabled);
    });
    const showAnonymousPublish = await app.getAnonymousContentVisibility();
    this.updateAnonymousContentVisibility(showAnonymousPublish);
    const circles = await listCircles().catch(() => []);
    let selectedId = options.circleId ?? '';
    let selectedName = '选择分类';
    if (selectedId) {
      const c = circles.find((x) => x.id === selectedId);
      if (c) selectedName = `${c.icon ? c.icon + ' ' : ''}${c.name}`;
    } else if (circles.length > 0) {
      // 默认选「表白」圈（按名字匹配），否则第一个
      const prefer = circles.find((c) => c.name === '表白') ?? circles[0];
      if (prefer) {
        selectedId = prefer.id;
        selectedName = `${prefer.icon ? prefer.icon + ' ' : ''}${prefer.name}`;
      }
    }
    const initial: Partial<PageData> = {
      circles,
      selectedCircleId: selectedId,
      selectedCircleName: selectedName,
      societyId: options.editId ? '' : societyId, // 编辑不改社团关联，仅新建携带
    };

    // P1-10 编辑模式：从 storage 取出被编辑帖
    if (options.editId) {
      const draft = wx.getStorageSync<PostVo | null>('yitong_edit_post_draft');
      if (draft && draft.id === options.editId) {
        const c = circles.find((x) => x.id === draft.circleId);
        if (c) {
          initial.selectedCircleId = c.id;
          initial.selectedCircleName = `${c.icon ? c.icon + ' ' : ''}${c.name}`;
        }
        initial.content = draft.content;
        initial.hasContent = draft.content.trim().length > 0;
        initial.images = draft.images ?? [];
        initial.originalImages = draft.images ?? [];
        // CR-007 编辑模式保留原视频（未替换则透传，修复此前编辑保存丢视频）
        initial.keptVideoUrl = draft.videoUrl ?? '';
        initial.keptVideoCover = draft.videoCover ?? '';
        if (showAnonymousPublish) {
          initial.isAnonymous = !!draft.isAnonymous;
        }
        // P24-01：历史服务端 DRAFT 草稿编辑时映射为公开，保存即完成迁移（不再回写 DRAFT）
        initial.visibility = draft.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
        initial.allowComment = draft.allowComment !== false; // P3 开放评论回填（旧帖默认开放）
        // 标记标签选中态
        const tags = PRESET_TAGS.map((name) => ({ name, selected: (draft.tags ?? []).includes(name) }));
        initial.tags = tags;
        initial.tagCount = tags.filter((t) => t.selected).length;
        initial.editId = draft.id;
        // P0-31 编辑模式：原帖已带投票则不能修改（编辑仅可给从未有过投票的帖新增）
        initial.editHasVote = !!draft.hasVote;
        // P0-30 编辑模式回填版块与陪诊信息（版块树加载完成后校验有效性）
        if (draft.boardId) {
          initial.selectedBoardId = draft.boardId;
          initial.selectedBoardName = draft.boardName || draft.boardId;
          initial.isPeizhen = draft.boardId === PEIZHEN_BOARD_ID;
        }
        if (draft.peizhenInfo) {
          initial.peizhen = {
            hospital: draft.peizhenInfo.hospital ?? '',
            visitDate: draft.peizhenInfo.visitDate ?? '',
            visitTime: draft.peizhenInfo.visitTime ?? '',
            department: draft.peizhenInfo.department ?? '',
            reward: draft.peizhenInfo.reward ?? '',
          };
          initial.peizhenServices = PEIZHEN_SERVICE_OPTIONS.map((name) => ({
            name,
            selected: (draft.peizhenInfo?.services ?? []).includes(name),
          }));
        }
        wx.removeStorageSync('yitong_edit_post_draft');
      }
    }

    this.setData(initial as PageData);
    // P3 热搜词条（DuoRelease hot-keyword-box；失败静默不阻塞发帖）
    void this.loadHotKeywords();
    // P0-30/P3 版块选择器：进入时拉分区+版块；入口带入 boardId > 编辑草稿 boardId > 上次记忆（仅全新发帖）> 未选（必选，须用户选）
    void this.loadBoardSections(options.boardId);
    // P24-01 本地草稿：仅新建发帖时检查未发布草稿并弹窗询问恢复/放弃
    if (!options.editId) this.promptRestoreLocalDraft();
  },

  onHide() {
    // 离开页面（切后台/跳转）保存本地草稿
    this.saveLocalDraft();
  },

  onUnload() {
    this.saveLocalDraft();
    this.clearDraftSaveTimer();
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    this.clearTopicIntroTimer();
    unbindAnonymousContentVisibility(this);
  },

  // ===== P24-01 本地草稿（wx.setStorage；自动保存 / 离开保存 / 恢复弹窗 / 放弃清除 / 发布成功清除） =====

  /** 是否有可保存的草稿内容（空表单不落 Storage，避免无意义恢复提示） */
  hasDraftContent(): boolean {
    const d = this.data;
    if (d.content.trim()) return true;
    if (d.images.length > 0 || d.video) return true;
    if (d.keptVideoUrl) return true;
    if (d.voteEnabled) return true;
    const p = d.peizhen;
    if (p.hospital || p.visitDate || p.visitTime || p.department || p.reward) return true;
    return d.peizhenServices.some((s) => s.selected);
  },

  scheduleDraftSave() {
    if (this.data.editId || this.draftSubmitted) return;
    this.clearDraftSaveTimer();
    this.draftSaveTimer = setTimeout(() => {
      this.draftSaveTimer = null;
      this.saveLocalDraft();
    }, DRAFT_AUTO_SAVE_MS);
  },

  clearDraftSaveTimer() {
    if (this.draftSaveTimer) {
      clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
  },

  saveLocalDraft() {
    // 编辑模式走原帖编辑（yitong_edit_post_draft），发布成功后不再保存
    if (this.data.editId || this.draftSubmitted) return;
    if (!this.hasDraftContent()) {
      this.clearLocalDraft();
      return;
    }
    const d = this.data;
    const draft: LocalPostDraft = {
      version: 1,
      savedAt: Date.now(),
      selectedCircleId: d.selectedCircleId,
      selectedCircleName: d.selectedCircleName,
      content: d.content,
      images: d.images,
      tags: d.tags.filter((t) => t.selected).map((t) => t.name),
      isAnonymous: d.isAnonymous,
      video: d.video,
      visibility: d.visibility,
      allowComment: d.allowComment,
      selectedTopicId: d.selectedTopicId,
      selectedTopicName: d.selectedTopicName,
      selectedTopicIntro: d.selectedTopicIntro,
      subBoards: d.subBoards,
      selectedSubBoardId: d.selectedSubBoardId,
      selectedSubBoardName: d.selectedSubBoardName,
      selectedBoardId: d.selectedBoardId,
      selectedBoardName: d.selectedBoardName,
      selectedGroupId: d.selectedGroupId,
      isPeizhen: d.isPeizhen,
      peizhen: { ...d.peizhen },
      peizhenServices: d.peizhenServices.filter((s) => s.selected).map((s) => s.name),
      voteEnabled: d.voteEnabled,
      voteTitle: d.voteTitle,
      voteOptions: d.voteOptions.map((o) => ({ text: o.text, imagePath: o.imagePath, imageUrl: o.imageUrl })),
      voteMultiple: d.voteMultiple,
      voteDays: d.voteDays,
    };
    try {
      wx.setStorageSync(LOCAL_DRAFT_KEY, draft);
    } catch {
      // Storage 写入失败（超限等）静默忽略，不阻塞发帖
    }
  },

  clearLocalDraft() {
    this.clearDraftSaveTimer();
    try {
      wx.removeStorageSync(LOCAL_DRAFT_KEY);
    } catch {
      // ignore
    }
  },

  /** 本地草稿是否可恢复（有内容或已选版块/视频） */
  isLocalDraftUsable(saved: LocalPostDraft): boolean {
    return !!(
      (saved.content && saved.content.trim()) ||
      (saved.images && saved.images.length > 0) ||
      saved.video ||
      saved.voteEnabled ||
      saved.selectedBoardId ||
      (saved.peizhen &&
        (saved.peizhen.hospital ||
          saved.peizhen.visitDate ||
          saved.peizhen.visitTime ||
          saved.peizhen.department ||
          saved.peizhen.reward)) ||
      (saved.peizhenServices && saved.peizhenServices.length > 0)
    );
  },

  /** 进入发帖页时检测本地草稿，弹窗询问恢复 / 放弃 */
  promptRestoreLocalDraft() {
    const saved = wx.getStorageSync<LocalPostDraft | null>(LOCAL_DRAFT_KEY);
    if (!saved || saved.version !== 1 || !this.isLocalDraftUsable(saved)) {
      if (saved) this.clearLocalDraft();
      return;
    }
    wx.showModal({
      title: '发现未发布的草稿',
      content: '是否恢复上次编辑的内容？',
      confirmText: '恢复',
      cancelText: '放弃',
      confirmColor: this.data.themeColor,
      success: (res) => {
        if (res.confirm) this.restoreLocalDraft(saved);
        else this.discardLocalDraft();
      },
    });
  },

  /** 恢复本地草稿到表单（按当前可见性开关收敛匿名/私密态） */
  restoreLocalDraft(saved: LocalPostDraft) {
    const tags = PRESET_TAGS.map((name) => ({ name, selected: (saved.tags ?? []).includes(name) }));
    const savedOptions = Array.isArray(saved.voteOptions) ? saved.voteOptions : [];
    const restoredOptions = savedOptions.map((o, i) => ({
      id: i,
      text: o?.text ?? '',
      imagePath: o?.imagePath ?? '',
      imageUrl: o?.imageUrl ?? '',
    }));
    const voteOptions =
      restoredOptions.length >= 2
        ? restoredOptions
        : [
            { id: 0, text: '', imagePath: '', imageUrl: '' },
            { id: 1, text: '', imagePath: '', imageUrl: '' },
          ];
    const p = saved.peizhen;
    this.setData({
      selectedCircleId: saved.selectedCircleId || this.data.selectedCircleId,
      selectedCircleName: saved.selectedCircleName || this.data.selectedCircleName,
      content: saved.content ?? '',
      hasContent: !!saved.content && saved.content.trim().length > 0,
      images: Array.isArray(saved.images) ? saved.images : [],
      originalImages: [],
      tags,
      tagCount: tags.filter((t) => t.selected).length,
      isAnonymous: !!saved.isAnonymous && this.data.showAnonymousPublish && !this.data.societyId,
      video: saved.video ?? null,
      keptVideoUrl: '',
      keptVideoCover: '',
      visibility: saved.visibility === 'PRIVATE' && this.data.showAnonymousPublish ? 'PRIVATE' : 'PUBLIC',
      allowComment: saved.allowComment !== false,
      selectedTopicId: saved.selectedTopicId ?? '',
      selectedTopicName: saved.selectedTopicName ?? '',
      selectedTopicIntro: saved.selectedTopicIntro ?? '',
      subBoards: Array.isArray(saved.subBoards) ? saved.subBoards : [],
      selectedSubBoardId: saved.selectedSubBoardId ?? '',
      selectedSubBoardName: saved.selectedSubBoardName ?? '',
      selectedBoardId: saved.selectedBoardId ?? '',
      selectedBoardName: saved.selectedBoardName || BOARD_UNSELECTED_NAME,
      selectedGroupId: saved.selectedGroupId ?? '',
      isPeizhen: !!saved.isPeizhen,
      peizhen: {
        hospital: p?.hospital ?? '',
        visitDate: p?.visitDate ?? '',
        visitTime: p?.visitTime ?? '',
        department: p?.department ?? '',
        reward: p?.reward ?? '',
      },
      peizhenServices: PEIZHEN_SERVICE_OPTIONS.map((name) => ({
        name,
        selected: (saved.peizhenServices ?? []).includes(name),
      })),
      voteEnabled: !!saved.voteEnabled,
      voteTitle: saved.voteTitle ?? '',
      voteOptions,
      nextOptionId: voteOptions.length,
      voteMultiple: !!saved.voteMultiple,
      voteDays: saved.voteDays ?? '',
    } as Partial<PageData>);
    wx.showToast({ title: '已恢复草稿', icon: 'none' });
  },

  /** 放弃草稿：清除本地 Storage（再次输入会重新自动保存） */
  discardLocalDraft() {
    this.clearLocalDraft();
  },

  // ===== P3 热搜词条（DuoRelease hot-keyword-box） =====

  async loadHotKeywords() {
    try {
      const r = await hotKeywords();
      this.setData({
        hotKeywords: r.list
          .filter((i) => !!i.keyword)
          .slice(0, 10)
          .map((i) => ({ text: i.keyword, business: !!i.isBusiness })),
      });
    } catch {
      // 热搜加载失败静默，不阻塞发帖
    }
  },

  onClickHotKeyword(e: WechatMiniprogram.TouchEvent) {
    const kw = e.currentTarget.dataset.keyword as string;
    if (!kw) return;
    // P31 搜索收口：热词点击统一进内容搜索页并预填关键词
    wx.navigateTo({ url: `/pages/content-search/index?keyword=${encodeURIComponent(kw)}` });
  },

  // ===== P0-30/P3 版块/话题选择（DuoRelease：版块/子版块必选；选择页 pages/post-create/select-topic） =====

  /** 拉分区 + 各分区版块树（GET /board/topics 一次拉取；失败容错为空=选择器仅显示空态） */
  async loadBoardSections(presetBoardId?: string) {
    let sections: BoardSection[] = [];
    try {
      const groups = await listReleaseTopics();
      sections = groups.map((g) => ({ id: g.group.id, name: g.group.name, intro: g.group.intro, boards: g.boards }));
    } catch {
      // 全量失败：选择器空态，不阻塞进入页面（提交时仍会要求选版块）
    }

    const patch: Partial<PageData> = { boardSections: sections, boardsLoaded: true };
    // 选择优先级：入口带入 boardId > 编辑草稿 boardId（已在 data）> 上次记忆（仅全新发帖）> 未选（必选，须用户选）
    // P3 返工：编辑场景不读上次记忆，避免把被编辑帖的版块静默替换成上次发帖所选版块
    const isEdit = !!this.data.editId;
    const memory = isEdit ? null : wx.getStorageSync<{ id: string; name: string } | null>(BOARD_MEMORY_KEY);
    const target = presetBoardId || this.data.selectedBoardId || memory?.id || '';
    if (target) {
      const found = this.findBoard(sections, target);
      if (found) {
        const top = found.parent ?? (found.board as BoardVo);
        const children = found.parent ? found.parent.children : (found.board as BoardVo).children ?? [];
        const sub: SubBoardVo | null = found.parent ? (found.board as SubBoardVo) : children[0] ?? null;
        const boardId = sub?.id ?? top.id;
        Object.assign(patch, {
          selectedTopicId: top.id,
          selectedTopicName: top.name,
          selectedTopicIntro: top.intro ?? '',
          subBoards: children,
          selectedSubBoardId: sub?.id ?? '',
          selectedSubBoardName: sub?.name ?? '',
          selectedBoardId: boardId,
          selectedBoardName: sub ? `${top.name} › ${sub.name}` : top.name,
          selectedGroupId: found.groupId,
          isPeizhen: boardId === PEIZHEN_BOARD_ID,
        } satisfies Partial<PageData>);
      } else if (this.data.editId && this.data.selectedBoardId === target) {
        // 编辑草稿的版块已失效（停用/删除）：回退未选，避免提交时被服务端 40021 拒
        Object.assign(patch, {
          selectedTopicId: '',
          selectedTopicName: '',
          selectedTopicIntro: '',
          subBoards: [],
          selectedSubBoardId: '',
          selectedSubBoardName: '',
          selectedBoardId: '',
          selectedBoardName: BOARD_UNSELECTED_NAME,
          selectedGroupId: '',
          isPeizhen: false,
        } satisfies Partial<PageData>);
      }
      // 记忆的版块失效：静默忽略（保持未选）
    }
    this.setData(patch as PageData);
    // 编辑模式仍无有效版块（存量帖无版块 / 版块已停用）：保持未选并提示用户重新选择
    const nextBoardId = patch.selectedBoardId !== undefined ? patch.selectedBoardId : this.data.selectedBoardId;
    if (isEdit && !nextBoardId) {
      wx.showToast({ title: '请选择版块', icon: 'none' });
    }
  },

  /** 在分区树中找版块（含子版块），返回 { board, parent(子版块时为父版块), groupId } */
  findBoard(
    sections: BoardSection[],
    boardId: string,
  ): { board: BoardVo | SubBoardVo; parent: BoardVo | null; groupId: string } | null {
    for (const s of sections) {
      for (const b of s.boards) {
        if (b.id === boardId) return { board: b, parent: null, groupId: s.id };
        const child = b.children.find((c) => c.id === boardId);
        if (child) return { board: child, parent: b, groupId: s.id };
      }
    }
    return null;
  },

  /** 打开版块/话题选择页（duoduo pages/release/selectTopic；eventChannel 回传选择结果） */
  openTopicPicker() {
    wx.navigateTo({
      url: `/pages/post-create/select-topic/index?topicId=${encodeURIComponent(
        this.data.selectedTopicId,
      )}&subId=${encodeURIComponent(this.data.selectedSubBoardId)}`,
      events: {
        selectTopic: (selection: TopicSelection) => this.applyTopicSelection(selection),
      },
    });
  },

  /** 应用 select-topic 页回传选择：更新选择态 + 记忆 + 离开陪诊版块时清空陪诊表单 */
  applyTopicSelection(sel: TopicSelection) {
    const boardId = sel.subBoardId || sel.topicId;
    const isPeizhen = boardId === PEIZHEN_BOARD_ID;
    const displayName = sel.subBoardId ? `${sel.topicName} › ${sel.subBoardName}` : sel.topicName;
    const patch: Partial<PageData> = {
      selectedTopicId: sel.topicId,
      selectedTopicName: sel.topicName,
      selectedTopicIntro: sel.topicIntro,
      subBoards: sel.subBoards,
      selectedSubBoardId: sel.subBoardId,
      selectedSubBoardName: sel.subBoardName,
      selectedBoardId: boardId,
      selectedBoardName: displayName,
      selectedGroupId: sel.groupId,
      isPeizhen,
    };
    if (!isPeizhen) {
      // 切到非陪诊版块：清空陪诊表单（服务端同样会拒绝非陪诊帖携带陪诊信息）
      patch.peizhen = { hospital: '', visitDate: '', visitTime: '', department: '', reward: '' };
      patch.peizhenServices = PEIZHEN_SERVICE_OPTIONS.map((name) => ({ name, selected: false }));
    }
    wx.setStorageSync(BOARD_MEMORY_KEY, { id: boardId, name: displayName });
    this.setData(patch as PageData);
    this.scheduleDraftSave();
    // P18-2：选中顶级版块触发版块介绍（每版块首次一次）/ 自查（已读后按分区每次弹）
    this.maybeShowSelfCheck(boardId, sel.groupId, sel.topicId, sel.topicName, sel.topicIntro);
  },

  /** 发帖页内子版块 chips 切换（duoduo sub-topic-wrap；有子版块时必须选中其一；同分区子版块切换不重复弹介绍/自查） */
  onTapSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id?: string; name?: string };
    if (!id || id === this.data.selectedSubBoardId) return;
    const isPeizhen = id === PEIZHEN_BOARD_ID;
    const displayName = `${this.data.selectedTopicName || ''} › ${name || ''}`.replace(/^ › /, '');
    const patch: Partial<PageData> = {
      selectedSubBoardId: id,
      selectedSubBoardName: name || '',
      selectedBoardId: id,
      selectedBoardName: displayName,
      isPeizhen,
    };
    if (!isPeizhen) {
      patch.peizhen = { hospital: '', visitDate: '', visitTime: '', department: '', reward: '' };
      patch.peizhenServices = PEIZHEN_SERVICE_OPTIONS.map((n) => ({ name: n, selected: false }));
    }
    wx.setStorageSync(BOARD_MEMORY_KEY, { id, name: displayName });
    this.setData(patch as PageData);
    this.scheduleDraftSave();
  },

  /**
   * P18-2 发帖自查（duoduo DuoRelease.checkTipModal 口径）：
   * - 首次选中某顶级版块：弹「版块名 · 版块介绍」（intro，仅确定，5 秒自动关），Storage 按顶级版块 id 记已读；
   * - intro 为空：跳过介绍直接走分区自查；
   * - 已读后每次选中顶级版块：闲置交易分区弹闲置类自查 / 求助分区弹求助类自查。
   */
  maybeShowSelfCheck(boardId: string, groupId: string, topicId?: string, topicName?: string, topicIntro?: string) {
    const topId = topicId || this.data.selectedTopicId || boardId;
    const seen = wx.getStorageSync<Record<string, number> | null>(SELF_CHECK_SEEN_KEY) || {};
    if (!seen[topId]) {
      wx.setStorageSync(SELF_CHECK_SEEN_KEY, { ...seen, [topId]: 1 });
      const intro = (topicIntro ?? '').trim();
      if (intro) {
        this.showTopicIntro(topicName || this.data.selectedTopicName || '', intro);
        return;
      }
      // intro 为空：跳过版块介绍，直接按分区走自查
    }
    const isSale = groupId === XIANZHI_GROUP_ID;
    const isHelp = groupId === QIUZHU_GROUP_ID;
    if (!isSale && !isHelp) return;
    this.setData({
      selfCheckVisible: true,
      selfCheckKind: isSale ? 'sale' : 'help',
      selfCheckTitle: isSale ? '闲置类发帖的自查要求' : '求助类发帖的自查要求',
      selfCheckIntro: isSale
        ? '为了维护良好的市场秩序，请在发帖前知悉：'
        : '为了维护良好的社区氛围，请在发帖前确认：',
      selfCheckTips: isSale ? SALE_SELF_CHECK_TIPS : HELP_SELF_CHECK_TIPS,
      selfCheckConfirmText: isSale ? '我同意并继续' : '都做了,继续发帖',
      selfCheckCancelText: isSale ? '放弃发帖' : '前往搜索',
    } as Partial<PageData>);
  },

  /** 版块介绍弹窗（duoduo topicPopup：仅确定、5 秒自动关；标题「版块名 · 版块介绍」，intro 分段 TS 预计算） */
  showTopicIntro(topicName: string, intro: string) {
    this.clearTopicIntroTimer();
    const lines = intro
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    this.setData({
      topicIntroVisible: true,
      topicIntroTitle: `${topicName} · 版块介绍`,
      topicIntroLines: lines,
    } as Partial<PageData>);
    this.topicIntroTimer = setTimeout(() => {
      this.closeTopicIntro();
    }, TOPIC_INTRO_AUTO_CLOSE_MS);
  },

  closeTopicIntro() {
    this.clearTopicIntroTimer();
    if (this.data.topicIntroVisible) {
      this.setData({ topicIntroVisible: false });
    }
  },

  clearTopicIntroTimer() {
    if (this.topicIntroTimer) {
      clearTimeout(this.topicIntroTimer);
      this.topicIntroTimer = null;
    }
  },

  /** 自查弹窗：点遮罩仅关闭（不产生放弃/跳转副作用） */
  closeSelfCheck() {
    if (!this.data.selfCheckVisible) return;
    this.setData({ selfCheckVisible: false });
  },

  /** 自查弹窗：同意并继续（无额外动作，继续发帖流程） */
  onSelfCheckConfirm() {
    this.setData({ selfCheckVisible: false });
  },

  /** 自查弹窗：取消（闲置类=放弃发帖回广场；求助类=前往搜索） */
  onSelfCheckCancel() {
    const kind = this.data.selfCheckKind;
    this.setData({ selfCheckVisible: false });
    if (kind === 'sale') {
      this.clearBoard();
      this.clearLocalDraft(); // 放弃发帖：同步清除本地草稿
      wx.switchTab({ url: '/pages/square/index' });
    } else if (kind === 'help') {
      wx.navigateTo({ url: '/pages/content-search/index' });
    }
  },

  /** 清空版块选择（回到未选，提交必填会拦截） */
  clearBoard() {
    this.setData({
      selectedTopicId: '',
      selectedTopicName: '',
      selectedTopicIntro: '',
      subBoards: [],
      selectedSubBoardId: '',
      selectedSubBoardName: '',
      selectedBoardId: '',
      selectedBoardName: BOARD_UNSELECTED_NAME,
      selectedGroupId: '',
      isPeizhen: false,
      peizhen: { hospital: '', visitDate: '', visitTime: '', department: '', reward: '' },
      peizhenServices: PEIZHEN_SERVICE_OPTIONS.map((name) => ({ name, selected: false })),
    });
    wx.removeStorageSync(BOARD_MEMORY_KEY);
  },

  // ===== P0-30 陪诊结构化表单 =====

  onPeizhenInput(e: WechatMiniprogram.Input) {
    const field = e.currentTarget.dataset.field as keyof PeizhenForm;
    if (!field) return;
    this.setData({ [`peizhen.${field}`]: e.detail.value } as Partial<PageData>);
    this.scheduleDraftSave();
  },

  onPeizhenDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ 'peizhen.visitDate': e.detail.value as string } as Partial<PageData>);
    this.scheduleDraftSave();
  },

  onPeizhenTimeChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ 'peizhen.visitTime': e.detail.value as string } as Partial<PageData>);
    this.scheduleDraftSave();
  },

  /** 需要的服务多选 chips（数据驱动选中态，WXML 无表达式） */
  togglePeizhenService(e: WechatMiniprogram.TouchEvent) {
    const name = e.currentTarget.dataset.name as string;
    const items = this.data.peizhenServices.map((s) => ({ ...s }));
    const target = items.find((s) => s.name === name);
    if (!target) return;
    target.selected = !target.selected;
    this.setData({ peizhenServices: items });
    this.scheduleDraftSave();
  },

  // ===== P0-31/P3 发起投票（DuoRelease：选项图 / 可多选 / 有效期 1-30 天） =====

  toggleVote() {
    // P18-2 图标栏投票入口：编辑已有投票帖不可修改（原 switch 隐藏，改为入口守卫）
    if (this.data.editId && this.data.editHasVote) {
      wx.showToast({ title: '该帖已带投票，编辑不能修改投票', icon: 'none' });
      return;
    }
    // 匿名帖不允许带投票（防刷票；服务端同口径 20008）
    if (!this.data.voteEnabled && this.data.isAnonymous && this.data.showAnonymousPublish) {
      wx.showToast({ title: '匿名帖不支持投票，请先关闭匿名', icon: 'none' });
      return;
    }
    this.setData({ voteEnabled: !this.data.voteEnabled });
    this.scheduleDraftSave();
  },

  /** 投票有效期说明（duoduo voteTimeTip：原生 wx.showModal，规避原生 input 与自绘遮罩层级问题） */
  showVoteDaysTip() {
    wx.showModal({
      title: '投票有效期',
      content: `投票有效期是指帖子发布后可投票的有效期，最短 ${VOTE_MIN_DAYS} 天，最长 ${VOTE_MAX_DAYS} 天`,
      showCancel: false,
      confirmText: '我知道了',
      confirmColor: this.data.themeColor,
    });
  },

  onVoteTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ voteTitle: e.detail.value.slice(0, 30) });
    this.scheduleDraftSave();
  },

  onVoteOptionInput(e: WechatMiniprogram.Input) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    const options = this.data.voteOptions.map((o) => ({ ...o }));
    const target = options[idx];
    if (!target) return;
    target.text = e.detail.value.slice(0, 20);
    this.setData({ voteOptions: options });
    this.scheduleDraftSave();
  },

  addVoteOption() {
    if (this.data.voteOptions.length >= 6) {
      wx.showToast({ title: '最多 6 个选项', icon: 'none' });
      return;
    }
    const id = this.data.nextOptionId;
    this.setData({
      voteOptions: [...this.data.voteOptions, { id, text: '', imagePath: '', imageUrl: '' }],
      nextOptionId: id + 1,
    });
    this.scheduleDraftSave();
  },

  /** 删除选项：前 2 项不可删（duoduo 仅 index>=2 显示删除按钮） */
  removeVoteOption(e: WechatMiniprogram.TouchEvent) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    if (idx < 2) return;
    if (this.data.voteOptions.length <= 2) {
      wx.showToast({ title: '至少 2 个选项', icon: 'none' });
      return;
    }
    const options = [...this.data.voteOptions];
    options.splice(idx, 1);
    this.setData({ voteOptions: options });
    this.scheduleDraftSave();
  },

  /** P3 为投票选项选图（每项最多 1 张，上传在提交时统一进行） */
  chooseVoteOptionImage(e: WechatMiniprogram.TouchEvent) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const path = res.tempFiles[0]?.tempFilePath;
        if (!path) return;
        const options = this.data.voteOptions.map((o) => ({ ...o }));
        const target = options[idx];
        if (!target) return;
        target.imagePath = path;
        target.imageUrl = '';
        this.setData({ voteOptions: options });
        this.scheduleDraftSave();
      },
    });
  },

  removeVoteOptionImage(e: WechatMiniprogram.TouchEvent) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    const options = this.data.voteOptions.map((o) => ({ ...o }));
    const target = options[idx];
    if (!target) return;
    target.imagePath = '';
    target.imageUrl = '';
    this.setData({ voteOptions: options });
    this.scheduleDraftSave();
  },

  previewVoteOptionImage(e: WechatMiniprogram.TouchEvent) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    const o = this.data.voteOptions[idx];
    const url = o ? o.imagePath || o.imageUrl : '';
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  onVoteMultipleChange(e: WechatMiniprogram.SwitchChange) {
    this.setData({ voteMultiple: !!e.detail.value });
    this.scheduleDraftSave();
  },

  onVoteDaysInput(e: WechatMiniprogram.Input) {
    this.setData({ voteDays: e.detail.value.replace(/[^\d]/g, '').slice(0, 2) });
    this.scheduleDraftSave();
  },

  // 匿名开关联动：开匿名自动关投票（匿名帖不允许带投票）；社团主页发帖不支持匿名
  toggleAnonymous() {
    if (this.data.societyId && !this.data.isAnonymous) {
      wx.showToast({ title: '匿名帖不支持关联社团', icon: 'none' });
      return;
    }
    const next = !this.data.isAnonymous;
    this.setData({ isAnonymous: next, ...(next ? { voteEnabled: false } : {}) });
    this.scheduleDraftSave();
  },

  /** 投票表单校验：返回错误文案（'' = 通过）。开关关/编辑已有投票帖恒通过 */
  validateVoteForm(): string {
    if (!this.data.voteEnabled) return '';
    if (this.data.editId && this.data.editHasVote) return ''; // 已有投票不可改也不可重复携带
    if (this.data.isAnonymous && this.data.showAnonymousPublish) {
      return '匿名帖不支持投票，请关闭匿名或投票';
    }
    const raw = this.data.voteOptions;
    if (raw.length < 2) return '投票至少填 2 个选项';
    if (raw.length > 6) return '投票最多 6 个选项';
    for (const o of raw) {
      if (!o.text.trim()) return '请填写选项';
    }
    const options = raw.map((o) => o.text.trim());
    const seen = new Set<string>();
    for (const o of options) {
      if (seen.has(o)) return '投票选项不能重复';
      seen.add(o);
    }
    // P3 有效期：必填，1~30 天（duoduo 最短 1 天、最长 30 天）
    const daysStr = this.data.voteDays.trim();
    if (!/^\d+$/.test(daysStr)) return `请填写投票有效期（${VOTE_MIN_DAYS}-${VOTE_MAX_DAYS} 天）`;
    const days = Number(daysStr);
    if (days < VOTE_MIN_DAYS || days > VOTE_MAX_DAYS) {
      return `投票有效期须为 ${VOTE_MIN_DAYS}-${VOTE_MAX_DAYS} 天`;
    }
    return '';
  },

  /** 归一化投票表单 → 提交载荷（含选项图上传；开关关/编辑已有投票帖返回 null=不携带；调用前先过 validateVoteForm） */
  async buildVotePayload(): Promise<PostVotePayload | null> {
    if (!this.data.voteEnabled) return null;
    if (this.data.editId && this.data.editHasVote) return null;
    const days = Number(this.data.voteDays.trim());
    if (!Number.isInteger(days) || days < VOTE_MIN_DAYS || days > VOTE_MAX_DAYS) return null;
    const options = this.data.voteOptions.map((o) => ({ ...o, text: o.text.trim() }));
    if (options.length < 2) return null;
    let uploading = false;
    const optionImages: string[] = [];
    try {
      for (const o of options) {
        if (o.imagePath && !o.imageUrl) {
          if (!uploading) {
            uploading = true;
            this.setData({ uploading: true });
            wx.showLoading({ title: '上传选项图...', mask: true });
          }
          o.imageUrl = await uploadImage(o.imagePath, 'posts');
        }
        optionImages.push(o.imageUrl || '');
      }
    } finally {
      if (uploading) this.setData({ uploading: false });
    }
    const title = this.data.voteTitle.trim();
    return {
      ...(title ? { title } : {}),
      type: this.data.voteMultiple ? 2 : 1,
      options: options.map((o) => o.text),
      optionImages,
      expireAt: new Date(Date.now() + days * DAY_MS).toISOString(),
    };
  },

  // P3 开放评论开关（默认开放；关闭后服务端拦截新评论）
  onAllowCommentChange(e: WechatMiniprogram.SwitchChange) {
    this.setData({ allowComment: !!e.detail.value });
    this.scheduleDraftSave();
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const canAnonymous = enabled && !this.data.societyId;
    this.setData({
      showAnonymousPublish: enabled,
      ...(!canAnonymous ? { isAnonymous: false } : {}),
      // CR-007 匿名内容关闭时隐藏私密发布选项；已选私密则重置为公开
      ...(!enabled && this.data.visibility === 'PRIVATE' ? { visibility: 'PUBLIC' } : {}),
    });
  },

  // P1-11 可见性切换（公开/私密；P24-01 起草稿为本地草稿，不再提供 DRAFT 选项）
  setVisibility(e: WechatMiniprogram.TouchEvent) {
    const raw = e.currentTarget.dataset.visibility as string;
    if (raw !== 'PUBLIC' && raw !== 'PRIVATE') return;
    this.setData({ visibility: raw });
    this.scheduleDraftSave();
  },

  openCirclePicker() {
    this.setData({ showCirclePicker: true });
  },
  closeCirclePicker() {
    this.setData({ showCirclePicker: false });
  },
  pickCircle(e: WechatMiniprogram.TouchEvent) {
    const { id, name, icon } = e.currentTarget.dataset as { id: string; name: string; icon: string };
    this.setData({
      selectedCircleId: id,
      selectedCircleName: `${icon ? icon + ' ' : ''}${name}`,
      showCirclePicker: false,
    });
    this.scheduleDraftSave();
  },

  onContentInput(e: WechatMiniprogram.Input) {
    const v = e.detail.value;
    this.cursor = (e.detail as { cursor?: number }).cursor ?? v.length;
    this.setData({ content: v, hasContent: v.trim().length > 0 });
    this.scheduleDraftSave();
  },

  // 表情面板
  toggleEmoji() {
    this.setData({ showEmoji: !this.data.showEmoji });
  },
  insertEmoji(e: WechatMiniprogram.TouchEvent) {
    const emoji = e.currentTarget.dataset.emoji as string;
    const c = this.data.content;
    const pos = this.cursor;
    const next = c.slice(0, pos) + emoji + c.slice(pos);
    this.cursor = pos + emoji.length;
    this.setData({ content: next, hasContent: next.trim().length > 0 });
    this.scheduleDraftSave();
  },

  // 标签选择（多选，最多 MAX_TAGS）
  toggleTag(e: WechatMiniprogram.TouchEvent) {
    const name = e.currentTarget.dataset.name as string;
    const tags = this.data.tags.map((t) => ({ ...t }));
    const target = tags.find((t) => t.name === name);
    if (!target) return;
    if (target.selected) {
      target.selected = false;
    } else {
      const selectedCount = tags.filter((t) => t.selected).length;
      if (selectedCount >= MAX_TAGS) {
        wx.showToast({ title: `最多 ${MAX_TAGS} 个标签`, icon: 'none' });
        return;
      }
      target.selected = true;
    }
    this.setData({ tags, tagCount: tags.filter((t) => t.selected).length });
    this.scheduleDraftSave();
  },

  // P18-2 媒体删除改为右上角显式红叉常显（点击即删，去掉长按呼出）；删除后网格自动重排

  // 图片选择（与视频互斥）
  chooseImage() {
    if (this.data.video || this.data.keptVideoUrl) {
      wx.showToast({ title: '视频与图片不可同时发布', icon: 'none' });
      return;
    }
    const remain = MAX_IMAGES - this.data.images.length;
    if (remain <= 0) {
      wx.showToast({ title: `最多 ${MAX_IMAGES} 张图`, icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const paths = res.tempFiles.map((f) => f.tempFilePath);
        this.setData({ images: [...this.data.images, ...paths] });
        this.scheduleDraftSave();
      },
    });
  },
  removeImage(e: WechatMiniprogram.TouchEvent) {
    const idx = e.currentTarget.dataset.idx as number;
    const imgs = [...this.data.images];
    imgs.splice(idx, 1);
    this.setData({ images: imgs });
    this.scheduleDraftSave();
  },
  previewImage(e: WechatMiniprogram.TouchEvent) {
    const { src } = e.currentTarget.dataset as { src: string };
    wx.previewImage({ current: src, urls: this.data.images });
  },

  // 视频选择（与图片互斥）
  chooseVideo() {
    if (this.data.images.length > 0) {
      wx.showToast({ title: '视频与图片不可同时发布', icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: 1,
      mediaType: ['video'],
      maxDuration: CAMERA_MAX_DURATION,
      sourceType: ['album', 'camera'],
      success: (res) => {
        const f = res.tempFiles[0];
        if (!f) return;
        if ((f.duration ?? 0) > MAX_VIDEO_DURATION) {
          wx.showToast({ title: '视频不能超过 2 分钟', icon: 'none' });
          return;
        }
        this.setData({
          video: {
            localPath: f.tempFilePath,
            coverLocalPath: f.thumbTempFilePath ?? '',
            duration: f.duration ?? 0,
          },
          keptVideoUrl: '', // CR-007 替换后不再保留原视频
          keptVideoCover: '',
        });
        this.scheduleDraftSave();
      },
    });
  },
  removeVideo() {
    this.setData({ video: null, keptVideoUrl: '', keptVideoCover: '' });
    this.scheduleDraftSave();
  },

  /**
   * 提交入口：同步校验（内容/分类/陪诊格式/投票）→ doSubmit
   * 批2阶段5：发帖自查已移至选中版块时触发（原版 DuoRelease.checkTipModal 时机），提交时不再做关键词扫弹窗
   */
  submit() {
    if (this.data.submitting || this.data.uploading) return;
    const content = this.data.content.trim();
    if (!content) {
      wx.showToast({ title: '说点什么吧', icon: 'none' });
      return;
    }
    if (content.length > MAX_CONTENT) {
      wx.showToast({ title: `内容不超过 ${MAX_CONTENT} 字`, icon: 'none' });
      return;
    }
    if (!this.data.selectedCircleId) {
      wx.showToast({ title: '请选择分类', icon: 'none' });
      return;
    }
    // P3 版块/子版块必选（DuoRelease checkPost 同口径：请选择版块 / 请选择子版块）
    if (!this.data.selectedBoardId) {
      wx.showToast({ title: '请选择版块', icon: 'none' });
      return;
    }
    if (this.data.subBoards.length > 0 && !this.data.selectedSubBoardId) {
      wx.showToast({ title: '请选择子版块', icon: 'none' });
      return;
    }
    // 陪诊结构化字段格式校验（选填，但填了必须合规；日期/时间来自 picker 天然合规，此处兜底）
    if (this.data.isPeizhen) {
      const p = this.data.peizhen;
      if (p.visitDate && !DATE_RE.test(p.visitDate)) {
        wx.showToast({ title: '就诊日期须为 YYYY-MM-DD', icon: 'none' });
        return;
      }
      if (p.visitTime && !TIME_RE.test(p.visitTime)) {
        wx.showToast({ title: '就诊时间须为 HH:MM', icon: 'none' });
        return;
      }
    }

    // P0-31/P3 投票表单校验（匿名互斥 / 2~6 项 / 不重复 / 有效期 1-30 天）
    const voteError = this.validateVoteForm();
    if (voteError) {
      wx.showToast({ title: voteError, icon: 'none' });
      return;
    }

    void this.doSubmit();
  },

  /** 归一化陪诊表单 → 提交载荷（全空返回 null=不携带） */
  buildPeizhenPayload(): PeizhenInfo | null {
    if (!this.data.isPeizhen) return null;
    const p = this.data.peizhen;
    const services = this.data.peizhenServices.filter((s) => s.selected).map((s) => s.name);
    const hospital = p.hospital.trim() || null;
    const visitDate = p.visitDate || null;
    const visitTime = p.visitTime || null;
    const department = p.department.trim() || null;
    const reward = p.reward.trim() || null;
    if (!hospital && !visitDate && !visitTime && !department && !reward && services.length === 0) {
      return null;
    }
    return { hospital, visitDate, visitTime, department, services, reward };
  },

  async doSubmit() {
    this.setData({ submitting: true });
    wx.showLoading({ title: '发布中...', mask: true });
    // P0-30/P3 版块（必选）+ 陪诊信息载荷；P3 开放评论；投票载荷在 try 内（含选项图上传）
    const boardId = this.data.selectedBoardId;
    const peizhenInfo = this.buildPeizhenPayload();
    let successToast = '';
    let failedMessage = '';
    try {
      // R2 按 originalImages 身份分区：已上传 URL 透传，仅本地路径上传（编辑模式 images 混存 URL+本地路径，
      //    旧逻辑对全数组调 uploadImages 会把 URL 当 filePath 传给 wx.uploadFile 必败；且旧 finalImages 会拼重复）
      const originalSet = new Set(this.data.originalImages);
      const keptUrls: string[] = [];
      const toUpload: string[] = [];
      for (const img of this.data.images) {
        if (originalSet.has(img)) keptUrls.push(img);
        else toUpload.push(img);
      }
      let uploadedUrls: string[] = [];
      if (toUpload.length > 0) {
        this.setData({ uploading: true });
        wx.showLoading({ title: '上传图片...', mask: true });
        uploadedUrls = await uploadImages(toUpload, 'posts');
        this.setData({ uploading: false });
      }
      const finalImageUrls = [...keptUrls, ...uploadedUrls];
      // 上传视频 + 封面
      let videoUrl: string | undefined;
      let videoCover: string | undefined;
      if (this.data.video) {
        this.setData({ uploading: true });
        wx.showLoading({ title: '上传视频...', mask: true });
        videoUrl = await uploadVideo(this.data.video.localPath, 'posts');
        if (this.data.video.coverLocalPath) {
          videoCover = await uploadImage(this.data.video.coverLocalPath, 'posts');
        }
        this.setData({ uploading: false });
      } else if (this.data.keptVideoUrl) {
        // CR-007 编辑未替换视频：原视频透传（修复此前编辑保存丢视频）
        videoUrl = this.data.keptVideoUrl;
        videoCover = this.data.keptVideoCover || undefined;
      }
      // P3 投票载荷（含选项图上传；编辑已有投票帖恒 null=不携带）
      const vote = await this.buildVotePayload();
      wx.showLoading({ title: this.data.editId ? '保存中...' : '发布中...', mask: true });
      const selectedTagNames = this.data.tags.filter((t) => t.selected).map((t) => t.name);
      if (this.data.editId) {
        await editPost(this.data.editId, {
          content: this.data.content.trim(),
          images: finalImageUrls,
          tags: selectedTagNames,
          isAnonymous: this.data.showAnonymousPublish && this.data.isAnonymous,
          videoUrl,
          videoCover,
          visibility: this.data.visibility,
          allowComment: this.data.allowComment,
          boardId, // P0-30/P3：必选版块（子版块优先）
          peizhenInfo, // P0-30：非陪诊版块服务端恒清（防残留）
          vote, // P0-31：仅从未有过投票的帖可新增（服务端同口径 20007）
        });
        const t = this.data.visibility === 'PRIVATE' ? '已存为私密' : '已保存';
        successToast = t;
      } else {
        await createPost(this.data.selectedCircleId, {
          content: this.data.content.trim(),
          images: finalImageUrls,
          tags: selectedTagNames,
          isAnonymous: this.data.showAnonymousPublish && this.data.isAnonymous && !this.data.societyId,
          videoUrl,
          videoCover,
          visibility: this.data.visibility,
          allowComment: this.data.allowComment,
          boardId, // P0-30/P3：必选版块（子版块优先）
          peizhenInfo, // P0-30：仅陪诊版块携带（服务端强校验）
          vote, // P0-31/P3：发起投票（可空；匿名帖服务端 20008 拒）
          societyId: this.data.societyId || undefined, // P25-W2 社团主页发帖关联（服务端校验成员/管理员权限）
        });
        const t = this.data.visibility === 'PRIVATE' ? '已存为私密' : '发布成功';
        successToast = t;
      }
    } catch (e) {
      // 服务层已 toast，但会被下方 hideLoading 吞掉（toast/loading 共用原生视图）——hideLoading 后补一次提示
      failedMessage = e instanceof Error && e.message ? e.message : '发布失败，请稍后重试';
    } finally {
      wx.hideLoading();
      this.setData({ submitting: false, uploading: false });
    }
    if (successToast) {
      // P24-01 发布成功清除本地草稿，并阻止离开页面（onHide/onUnload）回写
      this.draftSubmitted = true;
      this.clearLocalDraft();
      wx.showToast({ title: successToast, icon: 'success' });
      // 返回上一页并刷新
      setTimeout(() => {
        const pages = getCurrentPages();
        const prev = pages[pages.length - 2];
        if (prev && typeof (prev as { onShow?: () => void }).onShow === 'function') {
          (prev as { onShow: () => void }).onShow();
        }
        wx.navigateBack();
      }, 600);
    } else if (failedMessage) {
      wx.showToast({ title: failedMessage, icon: 'none' });
    }
  },
});

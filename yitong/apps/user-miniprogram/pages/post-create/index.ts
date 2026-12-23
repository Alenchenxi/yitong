import type { AppInstance } from '../../app';
import { listCircles, createPost, editPost, type Circle, type PostVo, type PeizhenInfo, type PostVotePayload } from '../../services/confession';
import { listBoardGroups, getBoardGroupBoards, type BoardVo, type SubBoardVo } from '../../services/board';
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

/** P0-31 投票选项（本地 id 供 wx:key 稳定 diff；text 提交前 trim 校验） */
interface VoteOptionItem {
  id: number;
  text: string;
}

/** P0-30 版块选择器数据：分区 → 顶级版块（含子版块） */
interface BoardSection {
  id: string;
  name: string;
  intro: string | null;
  boards: BoardVo[];
}

/** P0-30 陪诊结构化表单（编辑草稿回填 / 提交归一都用这个形状） */
interface PeizhenForm {
  hospital: string;
  visitDate: string;
  visitTime: string;
  department: string;
  reward: string;
}

interface PageData {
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
  showDelete: boolean; // P2-83 朋友圈式：长按媒体呼出/收起右上角删除按钮
  editId: string; // P1-10 编辑模式：被编辑帖子 id（空=新建）
  visibility: 'PUBLIC' | 'PRIVATE' | 'DRAFT'; // P1-11 可见性选择
  scheduleEnabled: boolean; // P2-06 定时发布开关
  publishAt: string; // P2-06 定时发布时间（显示用，YYYY-MM-DD HH:mm）
  // ===== P0-30 版块选择器 =====
  boardSections: BoardSection[]; // 分区+版块树（进入时拉取；失败容错为空数组=选择器不可用）
  boardsLoaded: boolean; // 版块数据加载完成（空态文案区分）
  selectedBoardId: string; // 选中版块（空=不选，发「全部」流）
  selectedBoardName: string; // 选中版块名（显示用）
  selectedGroupId: string; // 选中版块所属分区（发帖自查判断闲置交易分区用）
  showBoardPicker: boolean; // 版块选择弹层
  activeGroupId: string; // 弹层当前分区 tab
  pickerStage: 'boards' | 'sub'; // 弹层阶段：选版块 / 选子版块
  subParent: BoardVo | null; // 子版块阶段的父版块
  isPeizhen: boolean; // 选中版块为陪诊（展示结构化表单）
  // ===== P0-30 陪诊结构化表单 =====
  peizhen: PeizhenForm;
  peizhenServices: TagItem[]; // 需要的服务（多选 chips，数据驱动选中态）
  // ===== P0-31 发起投票 =====
  voteEnabled: boolean; // 投票开关（匿名帖置灰并联动关闭）
  voteTitle: string; // 批2阶段5 投票主题（≤30 字，选填）
  voteOptions: VoteOptionItem[]; // 选项（带本地 id 供 wx:key；文案 2~6 项）
  nextOptionId: number; // 本地选项 id 自增（保证 wx:key 唯一，增删稳定 diff）
  voteExpireDate: string; // 截止日期（YYYY-MM-DD；空=默认 7 天）
  voteExpireTime: string; // 截止时间（HH:MM；日期选了时间为空时按 23:59 提交）
  editHasVote: boolean; // 编辑模式：原帖已带投票（不可改，隐藏投票区块显示提示）
  // ===== 批2阶段5 版块选中自查弹窗（duoduo checkTipModal 时机）=====
  selfCheckVisible: boolean;
  selfCheckKind: '' | 'sale' | 'help';
  selfCheckTitle: string;
  selfCheckIntro: string;
  selfCheckTips: string[];
  selfCheckConfirmText: string;
  selfCheckCancelText: string;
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
// 批2阶段5 发帖自查（原版 DuoRelease.checkTipModal 时机）：选中版块时按所属分区弹一次，Storage 记录已读版块
const SELF_CHECK_SEEN_KEY = 'yitong_board_selfcheck_seen';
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
// 上次所选版块记忆（Storage）：发帖人高频重复发同版块（陪诊/闲置），记忆省两次点击；首次用户默认不选
const BOARD_MEMORY_KEY = 'yitong_post_board_memory';
// 版块未选默认文案
const BOARD_UNSELECTED_NAME = '不选（进全部流）';

// 就诊日期/时间格式（与服务端 DTO 同口径；picker 产出即此格式，提交前再校验）
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

Page({
  data: {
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
    showDelete: false,
    editId: '',
    visibility: 'PUBLIC',
    scheduleEnabled: false,
    publishAt: '',
    boardSections: [],
    boardsLoaded: false,
    selectedBoardId: '',
    selectedBoardName: BOARD_UNSELECTED_NAME,
    selectedGroupId: '',
    showBoardPicker: false,
    activeGroupId: '',
    pickerStage: 'boards',
    subParent: null,
    isPeizhen: false,
    peizhen: { hospital: '', visitDate: '', visitTime: '', department: '', reward: '' },
    peizhenServices: PEIZHEN_SERVICE_OPTIONS.map((name) => ({ name, selected: false })),
    voteEnabled: false,
    voteTitle: '',
    voteOptions: [{ id: 0, text: '' }, { id: 1, text: '' }],
    nextOptionId: 2,
    voteExpireDate: '',
    voteExpireTime: '',
    editHasVote: false,
    selfCheckVisible: false,
    selfCheckKind: '',
    selfCheckTitle: '',
    selfCheckIntro: '',
    selfCheckTips: [],
    selfCheckConfirmText: '',
    selfCheckCancelText: '',
  } as PageData,

  cursor: 0,

  async onLoad(options: { circleId?: string; editId?: string; boardId?: string; boardName?: string }) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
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
        initial.visibility = draft.visibility ?? 'PUBLIC';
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
    // P0-30 版块选择器：进入时拉分区+版块；入口带入 boardId > 编辑草稿 boardId > 上次记忆 > 默认不选
    void this.loadBoardSections(options.boardId);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
  },

  // ===== P0-30 版块选择器 =====

  /** 拉分区 + 各分区版块树（单分区失败跳过不阻塞；全失败容错为空=选择器仅显示空态） */
  async loadBoardSections(presetBoardId?: string) {
    let sections: BoardSection[] = [];
    try {
      const groups = await listBoardGroups();
      for (const g of groups) {
        try {
          const r = await getBoardGroupBoards(g.id);
          sections.push({ id: g.id, name: g.name, intro: g.intro, boards: r.boards });
        } catch {
          // 单分区失败跳过（选择器仍可用，缺的分区不显示）
        }
      }
    } catch {
      // 全量失败：选择器空态，不阻塞发帖（可不选版块发「全部」流）
    }

    const patch: Partial<PageData> = {
      boardSections: sections,
      boardsLoaded: true,
      activeGroupId: sections.length > 0 ? sections[0]!.id : '',
    };

    // 选择优先级：入口带入 boardId > 编辑草稿 boardId（已在 data）> 上次记忆 > 不选
    const memory = wx.getStorageSync<{ id: string; name: string } | null>(BOARD_MEMORY_KEY);
    const target = presetBoardId || this.data.selectedBoardId || memory?.id || '';
    if (target) {
      const found = this.findBoard(sections, target);
      if (found) {
        patch.selectedBoardId = found.board.id;
        patch.selectedBoardName = found.board.name;
        patch.selectedGroupId = found.groupId;
        patch.isPeizhen = found.board.id === PEIZHEN_BOARD_ID;
        patch.activeGroupId = found.groupId;
      } else if (this.data.editId && this.data.selectedBoardId === target) {
        // 编辑草稿的版块已失效（停用/删除）：回退不选，避免提交时被服务端 40021 拒
        patch.selectedBoardId = '';
        patch.selectedBoardName = BOARD_UNSELECTED_NAME;
        patch.selectedGroupId = '';
        patch.isPeizhen = false;
      }
      // 记忆的版块失效：静默忽略（保持不选）
    }
    this.setData(patch as PageData);
  },

  /** 在分区树中找版块（含子版块），返回 { board, groupId } */
  findBoard(sections: BoardSection[], boardId: string): { board: BoardVo | SubBoardVo; groupId: string } | null {
    for (const s of sections) {
      for (const b of s.boards) {
        if (b.id === boardId) return { board: b, groupId: s.id };
        const child = b.children.find((c) => c.id === boardId);
        if (child) return { board: child, groupId: s.id };
      }
    }
    return null;
  },

  openBoardPicker() {
    this.setData({
      showBoardPicker: true,
      pickerStage: 'boards',
      subParent: null,
      // 默认定位到已选版块所在分区（未选则保持当前/第一个分区）
      activeGroupId: this.data.selectedGroupId || this.data.activeGroupId || this.data.boardSections[0]?.id || '',
    });
  },
  closeBoardPicker() {
    this.setData({ showBoardPicker: false, pickerStage: 'boards', subParent: null });
  },

  /** 弹层分区 tab 切换（duoduo picker-tabs 形态） */
  onSwitchGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    this.setData({ activeGroupId: id, pickerStage: 'boards', subParent: null });
  },

  /** 点顶级版块：有子版块 → 进子版块选择；无 → 直接选中 */
  onTapBoard(e: WechatMiniprogram.TouchEvent) {
    const { board, group } = e.currentTarget.dataset as { board: BoardVo; group: string };
    if (!board?.id) return;
    if (board.children && board.children.length > 0) {
      this.setData({ pickerStage: 'sub', subParent: board });
      return;
    }
    this.applyBoard(board.id, board.name, group);
  },

  /** 子版块阶段：选子版块 */
  onPickSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id: string; name: string };
    if (!id) return;
    this.applyBoard(id, name, this.data.activeGroupId);
  },

  /** 子版块阶段：不选子版块，直接选父版块本身（父版块帖流含子版块聚合） */
  onPickParentDirect() {
    const parent = this.data.subParent;
    if (!parent) return;
    this.applyBoard(parent.id, parent.name, this.data.activeGroupId);
  },

  /** 子版块阶段：返回版块列表 */
  backToBoards() {
    this.setData({ pickerStage: 'boards', subParent: null });
  },

  /** 应用选中版块：更新选择态 + 记忆 + 离开陪诊版块时清空陪诊表单（防陈旧数据随帖提交） */
  applyBoard(boardId: string, boardName: string, groupId: string) {
    const isPeizhen = boardId === PEIZHEN_BOARD_ID;
    const patch: Partial<PageData> = {
      selectedBoardId: boardId,
      selectedBoardName: boardName,
      selectedGroupId: groupId,
      showBoardPicker: false,
      pickerStage: 'boards',
      subParent: null,
      isPeizhen,
    };
    if (!isPeizhen) {
      // 切到非陪诊版块：清空陪诊表单（服务端同样会拒绝非陪诊帖携带陪诊信息）
      patch.peizhen = { hospital: '', visitDate: '', visitTime: '', department: '', reward: '' };
      patch.peizhenServices = PEIZHEN_SERVICE_OPTIONS.map((name) => ({ name, selected: false }));
    }
    wx.setStorageSync(BOARD_MEMORY_KEY, { id: boardId, name: boardName });
    this.setData(patch as PageData);
    // 批2阶段5：选中版块触发发帖自查（按所属分区；每版块只弹一次）
    this.maybeShowSelfCheck(boardId, groupId);
  },

  /** 批2阶段5 发帖自查：闲置交易分区 / 求助分区版块首次选中时弹（Storage 按版块 id 记录已读） */
  maybeShowSelfCheck(boardId: string, groupId: string) {
    const isSale = groupId === XIANZHI_GROUP_ID;
    const isHelp = groupId === QIUZHU_GROUP_ID;
    if (!isSale && !isHelp) return;
    const seen = wx.getStorageSync<Record<string, number> | null>(SELF_CHECK_SEEN_KEY) || {};
    if (seen[boardId]) return;
    wx.setStorageSync(SELF_CHECK_SEEN_KEY, { ...seen, [boardId]: 1 });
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
      wx.switchTab({ url: '/pages/square/index' });
    } else if (kind === 'help') {
      wx.navigateTo({ url: '/pages/content-search/index' });
    }
  },

  /** 清空版块选择（回到「不选」，进全部流） */
  clearBoard() {
    this.setData({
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
  },

  onPeizhenDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ 'peizhen.visitDate': e.detail.value as string } as Partial<PageData>);
  },

  onPeizhenTimeChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ 'peizhen.visitTime': e.detail.value as string } as Partial<PageData>);
  },

  /** 需要的服务多选 chips（数据驱动选中态，WXML 无表达式） */
  togglePeizhenService(e: WechatMiniprogram.TouchEvent) {
    const name = e.currentTarget.dataset.name as string;
    const items = this.data.peizhenServices.map((s) => ({ ...s }));
    const target = items.find((s) => s.name === name);
    if (!target) return;
    target.selected = !target.selected;
    this.setData({ peizhenServices: items });
  },

  // ===== P0-31 发起投票 =====

  toggleVote() {
    // 匿名帖不允许带投票（防刷票；服务端同口径 20008）
    if (!this.data.voteEnabled && this.data.isAnonymous && this.data.showAnonymousPublish) {
      wx.showToast({ title: '匿名帖不支持投票，请先关闭匿名', icon: 'none' });
      return;
    }
    this.setData({ voteEnabled: !this.data.voteEnabled });
  },

  onVoteTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ voteTitle: e.detail.value.slice(0, 30) });
  },

  onVoteOptionInput(e: WechatMiniprogram.Input) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    const options = this.data.voteOptions.map((o) => ({ ...o }));
    const target = options[idx];
    if (!target) return;
    target.text = e.detail.value.slice(0, 20);
    this.setData({ voteOptions: options });
  },

  addVoteOption() {
    if (this.data.voteOptions.length >= 6) {
      wx.showToast({ title: '最多 6 个选项', icon: 'none' });
      return;
    }
    const id = this.data.nextOptionId;
    this.setData({ voteOptions: [...this.data.voteOptions, { id, text: '' }], nextOptionId: id + 1 });
  },

  removeVoteOption(e: WechatMiniprogram.TouchEvent) {
    const idx = Number((e.currentTarget.dataset as { idx?: unknown }).idx);
    if (!Number.isInteger(idx)) return;
    if (this.data.voteOptions.length <= 2) {
      wx.showToast({ title: '至少 2 个选项', icon: 'none' });
      return;
    }
    const options = [...this.data.voteOptions];
    options.splice(idx, 1);
    this.setData({ voteOptions: options });
  },

  onVoteExpireDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ voteExpireDate: e.detail.value as string });
  },

  onVoteExpireTimeChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ voteExpireTime: e.detail.value as string });
  },

  // 匿名开关联动：开匿名自动关投票（匿名帖不允许带投票）
  toggleAnonymous() {
    const next = !this.data.isAnonymous;
    this.setData({ isAnonymous: next, ...(next ? { voteEnabled: false } : {}) });
  },

  /** 投票表单校验：返回错误文案（'' = 通过）。开关关/编辑已有投票帖恒通过 */
  validateVoteForm(): string {
    if (!this.data.voteEnabled) return '';
    if (this.data.editId && this.data.editHasVote) return ''; // 已有投票不可改也不可重复携带
    if (this.data.isAnonymous && this.data.showAnonymousPublish) {
      return '匿名帖不支持投票，请关闭匿名或投票';
    }
    const options = this.data.voteOptions.map((o) => o.text.trim()).filter((o) => o.length > 0);
    if (options.length < 2) return '投票至少填 2 个选项';
    const seen = new Set<string>();
    for (const o of options) {
      if (seen.has(o)) return '投票选项不能重复';
      seen.add(o);
    }
    // 截止时间：不选 = 服务端默认 7 天；选了日期须晚于当前（时间空按 23:59）
    if (this.data.voteExpireDate) {
      const time = this.data.voteExpireTime || '23:59';
      const t = new Date(`${this.data.voteExpireDate}T${time}:00`);
      if (Number.isNaN(t.getTime()) || t.getTime() <= Date.now()) return '投票截止时间须晚于当前';
    }
    return '';
  },

  /** 归一化投票表单 → 提交载荷（开关关/编辑已有投票帖返回 null=不携带；调用前先过 validateVoteForm） */
  buildVotePayload(): PostVotePayload | null {
    if (!this.data.voteEnabled) return null;
    if (this.data.editId && this.data.editHasVote) return null;
    const options = this.data.voteOptions.map((o) => o.text.trim()).filter((o) => o.length > 0);
    if (options.length < 2) return null;
    const title = this.data.voteTitle.trim();
    const titlePart = title ? { title } : {};
    if (this.data.voteExpireDate) {
      const time = this.data.voteExpireTime || '23:59';
      const t = new Date(`${this.data.voteExpireDate}T${time}:00`);
      if (!Number.isNaN(t.getTime()) && t.getTime() > Date.now()) {
        return { ...titlePart, options, expireAt: t.toISOString() };
      }
    }
    return { ...titlePart, options };
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    this.setData({
      showAnonymousPublish: enabled,
      ...(!enabled ? { isAnonymous: false } : {}),
      // CR-007 匿名内容关闭时隐藏私密发布选项；已选私密则重置为公开
      ...(!enabled && this.data.visibility === 'PRIVATE' ? { visibility: 'PUBLIC' } : {}),
    });
  },

  // P1-11 可见性切换（公开/私密/草稿）
  setVisibility(e: WechatMiniprogram.TouchEvent) {
    const v = e.currentTarget.dataset.visibility as 'PUBLIC' | 'PRIVATE' | 'DRAFT';
    // P2-06 定时发布仅支持公开；切到非公开时关闭定时
    this.setData({ visibility: v, ...(v !== 'PUBLIC' ? { scheduleEnabled: false, publishAt: '' } : {}) });
  },

  // P2-06 定时发布开关
  toggleSchedule() {
    if (this.data.visibility !== 'PUBLIC' && !this.data.scheduleEnabled) {
      wx.showToast({ title: '仅公开帖支持定时发布', icon: 'none' });
      return;
    }
    this.setData({ scheduleEnabled: !this.data.scheduleEnabled, ...(this.data.scheduleEnabled ? { publishAt: '' } : {}) });
  },

  // P2-06 选择定时时间（datetime picker）
  onScheduleChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ publishAt: e.detail.value as string });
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
  },

  onContentInput(e: WechatMiniprogram.Input) {
    const v = e.detail.value;
    this.cursor = (e.detail as { cursor?: number }).cursor ?? v.length;
    this.setData({ content: v, hasContent: v.trim().length > 0 });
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
  },

  // P2-83 长按任意媒体：切换删除态（右上角删除按钮显隐，删除后网格自动重排）
  toggleDelete() {
    this.setData({ showDelete: !this.data.showDelete });
  },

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
      },
    });
  },
  removeImage(e: WechatMiniprogram.TouchEvent) {
    const idx = e.currentTarget.dataset.idx as number;
    const imgs = [...this.data.images];
    imgs.splice(idx, 1);
    this.setData({ images: imgs });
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
      },
    });
  },
  removeVideo() {
    this.setData({ video: null, keptVideoUrl: '', keptVideoCover: '', showDelete: false });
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

    // P0-31 投票表单校验（匿名互斥 / 2~6 项 / 不重复 / 截止时间未来）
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
    // P2-06 定时发布：校验时间且须为未来
    let publishAtIso: string | undefined;
    if (this.data.scheduleEnabled && this.data.visibility === 'PUBLIC') {
      if (!this.data.publishAt) {
        wx.showToast({ title: '请选择定时发布时间', icon: 'none' });
        this.setData({ submitting: false });
        wx.hideLoading();
        return;
      }
      const t = new Date(this.data.publishAt.replace(/-/g, '/').replace(' ', 'T'));
      if (Number.isNaN(t.getTime()) || t.getTime() <= Date.now()) {
        wx.showToast({ title: '定时时间须晚于当前', icon: 'none' });
        this.setData({ submitting: false });
        wx.hideLoading();
        return;
      }
      publishAtIso = t.toISOString();
    }
    // P0-30 版块 + 陪诊信息载荷；P0-31 投票载荷（编辑已有投票帖恒 null=不携带）
    const boardId = this.data.selectedBoardId || null;
    const peizhenInfo = this.buildPeizhenPayload();
    const vote = this.buildVotePayload();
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
          boardId, // P0-30：null=清空版块（编辑可撤回版块选择）
          peizhenInfo, // P0-30：非陪诊版块服务端恒清（防残留）
          vote, // P0-31：仅从未有过投票的帖可新增（服务端同口径 20007）
        });
        const t = this.data.visibility === 'DRAFT' ? '已存为草稿' : this.data.visibility === 'PRIVATE' ? '已存为私密' : '已保存';
        successToast = t;
      } else {
        await createPost(this.data.selectedCircleId, {
          content: this.data.content.trim(),
          images: finalImageUrls,
          tags: selectedTagNames,
          isAnonymous: this.data.showAnonymousPublish && this.data.isAnonymous,
          videoUrl,
          videoCover,
          visibility: this.data.visibility,
          publishAt: publishAtIso,
          boardId, // P0-30：null=不进版块（进「全部」流）
          peizhenInfo, // P0-30：仅陪诊版块携带（服务端强校验）
          vote, // P0-31：发起投票（可空；匿名帖服务端 20008 拒）
        });
        const t = publishAtIso
          ? '已设置定时发布'
          : this.data.visibility === 'DRAFT' ? '已存为草稿' : this.data.visibility === 'PRIVATE' ? '已存为私密' : '发布成功';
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

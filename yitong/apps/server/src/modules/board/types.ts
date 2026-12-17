// P0-28 版块体系 VO（duoduo getTopicsInGroup 语义）

/** 分区列表项（GET /board/groups） */
export interface BoardGroupVo {
  id: string;
  name: string;
  intro: string | null;
  sortOrder: number;
}

/** 子版块项（第三级） */
export interface SubBoardVo {
  id: string;
  name: string;
  intro: string | null;
  postCount: number;
}

/** 版块项（第二级；postCount 已包含其子版块计数） */
export interface BoardVo {
  id: string;
  name: string;
  intro: string | null;
  postCount: number;
  children: SubBoardVo[];
}

/** 分区下的版块列表（GET /board/groups/:id/boards，对应 duoduo getTopicsInGroup） */
export interface BoardGroupBoardsVo {
  group: BoardGroupVo;
  boards: BoardVo[];
}

/** 单个版块详情（介绍弹窗用；GET /board/:id） */
export interface BoardDetailVo extends BoardVo {
  groupId: string;
  groupName: string;
  parentId: string | null;
  parentName: string | null;
}

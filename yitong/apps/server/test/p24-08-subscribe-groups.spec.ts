import {
  SUBSCRIBE_TEMPLATE_GROUPS,
  SUBSCRIBE_TEMPLATE_SCENARIOS,
  WxSubscribeMessageService,
} from '../src/common/wx/wx-subscribe-message.service';

function makeService(
  env: Record<string, string | undefined>,
  options: { isMock?: boolean; override?: string | null } = {},
) {
  const config = { get: (key: string) => env[key] };
  const wxToken = {
    isMock: () => !!options.isMock,
    getAccessToken: jest.fn().mockResolvedValue('access-token'),
  };
  const prisma = {
    appConfig: {
      findUnique: jest.fn().mockResolvedValue(options.override ? { value: options.override } : null),
    },
  };
  return new WxSubscribeMessageService(config as never, wxToken as never, prisma as never);
}

const FULL_ENV: Record<string, string> = {
  WX_SUBSCRIBE_JOB_APPLY_TEMPLATE_ID: 'tpl_apply',
  WX_SUBSCRIBE_JOB_STATUS_TEMPLATE_ID: 'tpl_status',
  WX_SUBSCRIBE_ACTIVITY_REMIND_TEMPLATE_ID: 'tpl_activity',
  WX_SUBSCRIBE_SEARCH_TEMPLATE_ID: 'tpl_search',
  WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID: 'tpl_audit',
};

describe('P24-08 订阅消息模板 4 组映射', () => {
  it('4 组模板名称与 5 个现有场景映射齐全，每组均有场景', () => {
    expect(SUBSCRIBE_TEMPLATE_GROUPS.map((g) => g.name)).toEqual(['认证', '推送', '交付', '通用']);

    const groupKeys = new Set(SUBSCRIBE_TEMPLATE_GROUPS.map((g) => g.key));
    const scenarios = Object.values(SUBSCRIBE_TEMPLATE_SCENARIOS);
    expect(scenarios.map((s) => s.key).sort()).toEqual(
      ['activityRemind', 'communityAudit', 'jobApply', 'jobStatus', 'searchSubscription'],
    );
    for (const scenario of scenarios) {
      expect(groupKeys.has(scenario.group)).toBe(true);
      expect(scenario.envKey.startsWith('WX_SUBSCRIBE_')).toBe(true);
      expect(scenario.fields.length).toBeGreaterThan(0);
      expect(scenario.notificationTypes.length).toBeGreaterThan(0);
    }
    expect(new Set(scenarios.map((s) => s.group))).toEqual(new Set(['auth', 'push', 'delivery', 'general']));

    expect(SUBSCRIBE_TEMPLATE_SCENARIOS.communityAudit).toMatchObject({
      group: 'auth',
      envKey: 'WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID',
      templateName: '圈子审核结果通知',
      fields: 'thing1=圈子/事项、thing2=审核结果、thing3=说明、time5=审核时间',
    });
  });

  it('getTemplates 读取 5 个 env 键且 tmplIds 含 communityAudit（保持兼容顺序）', () => {
    const service = makeService(FULL_ENV);
    const templates = service.getTemplates();

    expect(templates).toMatchObject({
      jobApply: 'tpl_apply',
      jobStatus: 'tpl_status',
      activityRemind: 'tpl_activity',
      searchSubscription: 'tpl_search',
      communityAudit: 'tpl_audit',
    });
    expect(templates.tmplIds).toEqual([
      'tpl_apply',
      'tpl_status',
      'tpl_activity',
      'tpl_search',
      'tpl_audit',
    ]);
  });

  it('未配置的模板为 null 且 tmplIds 过滤空值（含仅配置 communityAudit）', () => {
    const none = makeService({}).getTemplates();
    expect(none.tmplIds).toEqual([]);
    expect(none.communityAudit).toBeNull();

    const onlyAudit = makeService({ WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID: 'tpl_audit' }).getTemplates();
    expect(onlyAudit.tmplIds).toEqual(['tpl_audit']);
  });

  it('getEffectiveTemplates：AppConfig 覆盖 searchSubscription 时保留 communityAudit 并替换旧 env 值', async () => {
    const service = makeService(FULL_ENV, { override: ' override_search ' });
    const effective = await service.getEffectiveTemplates();

    expect(effective.searchSubscription).toBe('override_search');
    expect(effective.communityAudit).toBe('tpl_audit');
    expect(effective.tmplIds).toEqual([
      'tpl_apply',
      'tpl_status',
      'tpl_activity',
      'override_search',
      'tpl_audit',
    ]);
    expect(effective.tmplIds).not.toContain('tpl_search');
  });
});

describe('P24-08 communityAudit 发送路由与字段', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ errcode: 0, errmsg: 'ok' }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('community_approved：走认证组模板，字段 thing1/thing2/thing3/time5，落地页 joined tab', async () => {
    const service = makeService(FULL_ENV);
    const outcome = await service.sendForNotification({
      openid: 'openid_creator',
      type: 'community_approved',
      title: '圈子 · 审核通过',
      content: '你的圈子「温大校园墙」已通过审核，现在可以使用了',
      targetType: 'community',
      targetId: 'community_1',
      createdAt: new Date(2026, 11, 27, 10, 20),
    });

    expect(outcome).toEqual({ sent: true, errcode: 0, errmsg: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.template_id).toBe('tpl_audit');
    expect(body.touser).toBe('openid_creator');
    expect(body.page).toBe('pages/community/mine/index?tab=joined');
    expect(body.data).toEqual({
      thing1: { value: '圈子 · 审核通过' },
      thing2: { value: '已通过' },
      thing3: { value: '你的圈子「温大校园墙」已通过审核，现在可' },
      time5: { value: '2026-12-27 10:20' },
    });
  });

  it('community_rejected：字段 thing2=未通过，落地页 rejected tab', async () => {
    const service = makeService(FULL_ENV);
    await service.sendForNotification({
      openid: 'openid_creator',
      type: 'community_rejected',
      title: '圈子 · 审核未通过',
      content: '你的圈子「测试圈」未通过审核：资料不全',
      targetType: 'community',
      targetId: 'community_2',
      createdAt: new Date(2026, 11, 27, 10, 20),
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.template_id).toBe('tpl_audit');
    expect(body.page).toBe('pages/community/mine/index?tab=rejected');
    expect(body.data.thing2).toEqual({ value: '未通过' });
    expect(body.data.thing1).toEqual({ value: '圈子 · 审核未通过' });
  });

  it('communityAudit 未配置时返回 no_template 且不发请求', async () => {
    const service = makeService({});
    const outcome = await service.sendForNotification({
      openid: 'openid_creator',
      type: 'community_approved',
      title: '圈子 · 审核通过',
      content: '已通过',
      targetType: 'community',
      targetId: 'community_1',
    });

    expect(outcome).toEqual({ sent: false, errcode: null, errmsg: 'no_template' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('现有 5 场景各自路由到对应模板 ID', async () => {
    const service = makeService(FULL_ENV);
    const cases: Array<[string, string, string, string | null, string]> = [
      ['job_apply', 'tpl_apply', 'job_post', 'job_1', 'pages/job/detail/index?id=job_1'],
      ['job_accept', 'tpl_status', 'application', null, 'pages/job/my-applications/index'],
      ['activity_reminder', 'tpl_activity', 'activity', 'act_1', 'pages/activity/detail/index?id=act_1'],
      ['search_subscription', 'tpl_search', 'post', 'post_1', 'pages/post-detail/index?id=post_1'],
      ['community_approved', 'tpl_audit', 'community', 'community_1', 'pages/community/mine/index?tab=joined'],
    ];
    for (const [type, templateId, targetType, targetId, expectedPage] of cases) {
      fetchMock.mockClear();
      await service.sendForNotification({
        openid: 'openid_1',
        type,
        title: '标题',
        content: '内容',
        targetType,
        targetId,
        job: type.startsWith('job_') ? { title: '兼职岗位' } : null,
        activity:
          type === 'activity_reminder'
            ? { title: '活动', startAt: new Date(2026, 11, 27, 10, 0), endAt: null, location: '温州大学', tip: '准时参加' }
            : null,
        search: type === 'search_subscription' ? { keyword: '考研', snippet: '考研资料分享' } : null,
      });
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      expect(body.template_id).toBe(templateId);
      expect(body.page).toBe(expectedPage);
    }
  });

  it('mock 模式直接跳过发送（mock_skip）', async () => {
    const service = makeService(FULL_ENV, { isMock: true });
    const outcome = await service.sendForNotification({
      openid: 'openid_1',
      type: 'community_approved',
      title: '标题',
      content: '内容',
      targetType: 'community',
      targetId: 'community_1',
    });
    expect(outcome).toEqual({ sent: false, errcode: null, errmsg: 'mock_skip' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

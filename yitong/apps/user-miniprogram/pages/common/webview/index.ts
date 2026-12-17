// H5 承载页（P0-29，duoduo pages/common/webview 同构）：
// 入参 query.url（encodeURIComponent 后的网页链接，必填）、query.title（可选，encodeURIComponent）。
// Banner targetType=H5 与其它 H5 场景统一跳本页；业务域名限制由小程序后台 web-view 域名白名单控制。
Page({
  data: {
    url: '',
  },

  onLoad(query: { url?: string; title?: string }) {
    const url = query.url ? decodeURIComponent(query.url) : '';
    const title = query.title ? decodeURIComponent(query.title) : '';
    this.setData({ url });
    if (title) {
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title });
    }
  },
});

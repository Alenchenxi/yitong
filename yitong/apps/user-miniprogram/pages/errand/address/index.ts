import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  createErrandAddress,
  listErrandAddresses,
  removeErrandAddress,
  setDefaultErrandAddress,
  updateErrandAddress,
  type ErrandAddressPayload,
  type ErrandAddressVo,
} from '../../../services/errand';
import { chooseLocation } from '../../../utils/choose-location';

const PHONE_RE = /^1\d{10}$/;

const GENDER_OPTIONS = [
  { value: 1, label: '先生' },
  { value: 2, label: '女士' },
  { value: 0, label: '保密' },
];

interface AddressItem extends ErrandAddressVo {
  detailText: string;
  contactText: string;
}

function decorate(item: ErrandAddressVo): AddressItem {
  const detailText = `${item.address}${item.detail ? ` ${item.detail}` : ''}`;
  const genderLabel = item.gender === 1 ? '先生' : item.gender === 2 ? '女士' : '';
  const contactText = `${item.username}${genderLabel ? ` ${genderLabel}` : ''} · ${item.phone}`;
  return { ...item, detailText, contactText };
}

Page({
  data: {
    ...themePageInitData(),
    list: [] as AddressItem[],
    loading: true,
    error: false,
    selectMode: false,
    showForm: false,
    editingId: '',
    username: '',
    gender: 1,
    phone: '',
    addressName: '',
    address: '',
    detail: '',
    latitude: null as number | null,
    longitude: null as number | null,
    formDefault: false,
    editingDefault: false,
    genderOptions: GENDER_OPTIONS,
    saving: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { select?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const selectMode = options.select === '1' || options.select === 'true';
    this.setData({ selectMode });
    wx.setNavigationBarTitle({ title: selectMode ? '选择地址' : '地址簿' });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    void this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ error: false });
    try {
      const list = await listErrandAddresses();
      this.setData({ list: (list || []).map(decorate), loading: false });
    } catch {
      this.setData({ error: true, loading: false });
    }
  },

  resetForm() {
    this.setData({
      editingId: '',
      username: '',
      gender: 1,
      phone: '',
      addressName: '',
      address: '',
      detail: '',
      latitude: null,
      longitude: null,
      formDefault: false,
      editingDefault: false,
    });
  },

  openCreate() {
    this.resetForm();
    this.setData({ showForm: true, formDefault: this.data.list.length === 0 });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
  },

  closeForm() {
    this.setData({ showForm: false });
  },

  openEditById(id: string) {
    const item = this.data.list.find((row) => row.id === id);
    if (!item) return;
    this.setData({
      showForm: true,
      editingId: item.id,
      username: item.username,
      gender: item.gender,
      phone: item.phone,
      addressName: item.addressName,
      address: item.address,
      detail: item.detail || '',
      latitude: item.latitude,
      longitude: item.longitude,
      formDefault: item.isDefault,
      editingDefault: item.isDefault,
    });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
  },

  openEdit(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) this.openEditById(id);
  },

  onInput(e: WechatMiniprogram.Input) {
    const key = e.currentTarget.dataset.key as string;
    this.setData({ [key]: e.detail.value });
  },

  pickGender(e: WechatMiniprogram.TouchEvent) {
    this.setData({ gender: Number(e.currentTarget.dataset.value) || 0 });
  },

  toggleDefault() {
    if (this.data.editingDefault && this.data.formDefault) {
      wx.showToast({ title: '默认地址不可取消，请将其他地址设为默认', icon: 'none' });
      return;
    }
    this.setData({ formDefault: !this.data.formDefault });
  },

  async chooseMap() {
    const loc = await chooseLocation();
    if (!loc) return;
    this.setData({
      addressName: loc.name || loc.address,
      address: loc.address || loc.name,
      latitude: loc.lat,
      longitude: loc.lng,
    });
  },

  async save() {
    if (this.data.saving) return;
    const username = this.data.username.trim();
    const phone = this.data.phone.trim();
    const addressName = this.data.addressName.trim();
    const address = this.data.address.trim();
    const detail = this.data.detail.trim();
    if (!username) {
      wx.showToast({ title: '请填写联系人', icon: 'none' });
      return;
    }
    if (!PHONE_RE.test(phone)) {
      wx.showToast({ title: '请填写正确的手机号', icon: 'none' });
      return;
    }
    if (!addressName) {
      wx.showToast({ title: '请填写地址名称', icon: 'none' });
      return;
    }
    if (!address) {
      wx.showToast({ title: '请填写详细地址', icon: 'none' });
      return;
    }
    const payload: ErrandAddressPayload = {
      username,
      gender: this.data.gender,
      phone,
      addressName,
      address,
      detail,
      isDefault: this.data.editingDefault ? true : this.data.formDefault,
    };
    if (typeof this.data.latitude === 'number' && typeof this.data.longitude === 'number') {
      payload.latitude = this.data.latitude;
      payload.longitude = this.data.longitude;
    }
    this.setData({ saving: true });
    try {
      if (this.data.editingId) {
        await updateErrandAddress(this.data.editingId, payload);
        wx.showToast({ title: '已保存', icon: 'success' });
      } else {
        const created = await createErrandAddress(payload);
        if (this.data.selectMode) {
          this.setData({ saving: false, showForm: false });
          this.emitSelection(created);
          return;
        }
        wx.showToast({ title: '已添加', icon: 'success' });
      }
      this.setData({ showForm: false });
      await this.load();
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ saving: false });
    }
  },

  async setDefault(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    try {
      await setDefaultErrandAddress(id);
      await this.load();
    } catch {
      /* toast 已由 request 处理 */
    }
  },

  remove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const name = (e.currentTarget.dataset.name as string) || '该地址';
    if (!id) return;
    wx.showModal({
      title: '删除地址',
      content: `确认删除「${name}」？`,
      confirmText: '删除',
      success: (res) => {
        if (res.confirm) void this.doRemove(id);
      },
    });
  },

  async doRemove(id: string) {
    try {
      await removeErrandAddress(id);
      wx.showToast({ title: '已删除', icon: 'success' });
      if (this.data.editingId === id) this.setData({ showForm: false, editingId: '' });
      await this.load();
    } catch {
      /* toast 已由 request 处理 */
    }
  },

  onCardTap(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const item = this.data.list[index];
    if (!item) return;
    if (this.data.selectMode) {
      this.emitSelection(item);
      return;
    }
    this.openEditById(item.id);
  },

  emitSelection(item: ErrandAddressVo) {
    const channel = (
      this as unknown as {
        getOpenerEventChannel?: () => { emit?: (name: string, data: ErrandAddressVo) => void };
      }
    ).getOpenerEventChannel?.();
    channel?.emit?.('selectAddress', item);
    wx.navigateBack();
  },
});

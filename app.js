(function () {
  'use strict';

  var STORAGE_KEY = 'personal_crm_app_v1';

  var PRESET_TAG_COLORS = [
    '#3b6cf5',
    '#059669',
    '#d97706',
    '#dc2626',
    '#7c3aed',
    '#0891b2',
    '#db2777',
    '#475569'
  ];

  var PRESET_MODULE_ICONS = [
    '📌', '📋', '💡', '📞', '🎁', '⭐', '🗂️', '🧾', '🔔', '📦'
  ];

  /**
   * Centralized registry of built-in extensible feature modules.
   * New built-in modules can be added here cleanly without rewriting navigation.
   */
  var FeatureRegistry = [
    {
      id: 'stats',
      name: '統計概覽面板',
      icon: '📊',
      description: '在客戶列表上方顯示摘要卡片，並提供左側「統計概覽」分類圖表頁。',
      defaultEnabled: true,
      hasSidebarView: true,
      viewId: 'stats',
      hasCustomerTab: false
    },
    {
      id: 'interactions',
      name: '客戶互動紀錄',
      icon: '📝',
      description: '在客戶詳細資料中記錄通話、LINE、見面洽談等時間軸紀錄。',
      defaultEnabled: true,
      hasSidebarView: false,
      viewId: null,
      hasCustomerTab: true
    },
    {
      id: 'reminders',
      name: '回訪提醒追蹤',
      icon: '📅',
      description: '為客戶設定回訪待辦事項，並在左側「回訪提醒」頁集中追蹤。',
      defaultEnabled: true,
      hasSidebarView: true,
      viewId: 'reminders',
      hasCustomerTab: true
    },
    {
      id: 'transactions',
      name: '消費與交易紀錄',
      icon: '💰',
      description: '記錄每位客戶的消費金額與項目，並在左側「交易總覽」頁彙總營收。',
      defaultEnabled: false,
      hasSidebarView: true,
      viewId: 'transactions',
      hasCustomerTab: true
    }
  ];

  var STANDARD_FIELD_LABELS = {
    name: '姓名',
    phone: '聯絡電話',
    email: '電子信箱',
    line: 'LINE / 通訊帳號',
    company: '公司 / 職稱',
    birthday: '生日',
    address: '聯絡地址',
    notes: '備註'
  };

  var FIELD_TYPE_LABELS = {
    text: '單行文字',
    textarea: '多行備註',
    number: '數字',
    date: '日期',
    select: '下拉選單'
  };

  var state = createDefaultState();
  var ui = {
    activeView: 'customers',
    activeCustomModuleId: null,
    activeTagFilter: 'ALL',
    searchQuery: '',
    sortBy: 'updatedDesc',
    selectedCustomerId: null,
    editingFieldId: null,
    editingTagId: null,
    editingModuleId: null,
    editingInteractionId: null,
    editingTransactionId: null,
    editingReminderId: null,
    editingCustomItemId: null
  };

  var approvalPendingResolve = null;

  /* -------------------------------------------------------------------------- */
  /*                              Utility Helpers                               */
  /* -------------------------------------------------------------------------- */

  function createId(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return '—';
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return y + '/' + m + '/' + day + ' ' + hh + ':' + mm;
  }

  function formatDateOnly(str) {
    if (!str) return '—';
    return String(str).slice(0, 10);
  }

  function formatCurrency(num) {
    var n = Number(num) || 0;
    return 'NT$ ' + n.toLocaleString('zh-TW');
  }

  function showToast(message, type) {
    var container = document.getElementById('toastContainer');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' toast-' + type : '');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3200);
  }

  /* -------------------------------------------------------------------------- */
  /*                           State & Persistence                              */
  /* -------------------------------------------------------------------------- */

  function createDefaultState() {
    var enabledModules = {};
    FeatureRegistry.forEach(function (mod) {
      enabledModules[mod.id] = !!mod.defaultEnabled;
    });

    return {
      version: 1,
      customers: [],
      tags: [
        { id: 'tag_vip', name: 'VIP 客戶', color: '#d97706' },
        { id: 'tag_lead', name: '潛在客戶', color: '#3b6cf5' },
        { id: 'tag_regular', name: '一般客戶', color: '#059669' },
        { id: 'tag_partner', name: '合作夥伴', color: '#7c3aed' }
      ],
      customFields: [],
      enabledModules: enabledModules,
      customModules: [],
      reminders: [],
      auditLog: []
    };
  }

  function sanitizeColor(val) {
    var s = typeof val === 'string' ? val.trim() : '';
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : '#3b6cf5';
  }

  function sanitizeCustomValues(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    Object.keys(obj).forEach(function (k) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      var val = obj[k];
      out[String(k)] = val === null || val === undefined ? '' : String(val);
    });
    return out;
  }

  function normalizeState(raw) {
    var def = createDefaultState();
    if (!raw || typeof raw !== 'object') return def;

    var mergedModules = Object.assign({}, def.enabledModules);
    if (raw.enabledModules && typeof raw.enabledModules === 'object') {
      Object.keys(def.enabledModules).forEach(function (modId) {
        if (Object.prototype.hasOwnProperty.call(raw.enabledModules, modId)) {
          mergedModules[modId] = !!raw.enabledModules[modId];
        }
      });
    }

    var customers = Array.isArray(raw.customers) ? raw.customers.map(function (c) {
      if (!c || typeof c !== 'object') return null;
      return {
        id: c.id ? String(c.id) : createId('cust'),
        name: String(c.name || ''),
        phone: String(c.phone || ''),
        email: String(c.email || ''),
        line: String(c.line || ''),
        company: String(c.company || ''),
        birthday: String(c.birthday || ''),
        address: String(c.address || ''),
        notes: String(c.notes || ''),
        tagIds: Array.isArray(c.tagIds) ? c.tagIds.map(String) : [],
        customValues: sanitizeCustomValues(c.customValues),
        interactions: Array.isArray(c.interactions) ? c.interactions.filter(function (x) { return x && typeof x === 'object'; }).map(function (x) {
          return {
            id: x.id ? String(x.id) : createId('int'),
            channel: String(x.channel || '互動'),
            note: String(x.note || ''),
            createdAt: String(x.createdAt || nowIso())
          };
        }) : [],
        transactions: Array.isArray(c.transactions) ? c.transactions.filter(function (x) { return x && typeof x === 'object'; }).map(function (x) {
          return {
            id: x.id ? String(x.id) : createId('tx'),
            date: String(x.date || ''),
            title: String(x.title || ''),
            amount: Number(x.amount) || 0
          };
        }) : [],
        createdAt: String(c.createdAt || nowIso()),
        updatedAt: String(c.updatedAt || c.createdAt || nowIso())
      };
    }).filter(Boolean) : [];

    var tags = Array.isArray(raw.tags) && raw.tags.length > 0
      ? raw.tags.filter(function (t) { return t && typeof t === 'object' && t.name; }).map(function (t) {
          return {
            id: t.id ? String(t.id) : createId('tag'),
            name: String(t.name),
            color: sanitizeColor(t.color)
          };
        })
      : def.tags;
    if (tags.length === 0) tags = def.tags;

    var customFields = Array.isArray(raw.customFields)
      ? raw.customFields.filter(function (f) { return f && typeof f === 'object' && f.name; }).map(function (f) {
          var allowedTypes = ['text', 'textarea', 'number', 'date', 'select'];
          var fType = allowedTypes.indexOf(f.type) !== -1 ? f.type : 'text';
          return {
            id: f.id ? String(f.id) : createId('cf'),
            name: String(f.name),
            type: fType,
            options: fType === 'select' && Array.isArray(f.options) ? f.options.map(String) : []
          };
        })
      : [];

    var customModules = Array.isArray(raw.customModules) ? raw.customModules.filter(function (m) { return m && typeof m === 'object'; }).map(function (m) {
      return {
        id: m.id ? String(m.id) : createId('mod'),
        name: String(m.name || '自訂功能'),
        icon: String(m.icon || '📌'),
        type: m.type === 'notes' ? 'notes' : 'checklist',
        description: String(m.description || ''),
        items: Array.isArray(m.items) ? m.items.filter(function (it) { return it && typeof it === 'object'; }).map(function (it) {
          return {
            id: it.id ? String(it.id) : createId('item'),
            title: String(it.title || ''),
            note: String(it.note || ''),
            done: !!it.done,
            createdAt: String(it.createdAt || nowIso())
          };
        }) : []
      };
    }) : [];

    var reminders = Array.isArray(raw.reminders)
      ? raw.reminders.filter(function (r) { return r && typeof r === 'object'; }).map(function (r) {
          return {
            id: r.id ? String(r.id) : createId('rem'),
            customerId: String(r.customerId || ''),
            dueDate: String(r.dueDate || ''),
            text: String(r.text || ''),
            done: !!r.done,
            createdAt: String(r.createdAt || nowIso())
          };
        })
      : [];

    var auditLog = Array.isArray(raw.auditLog)
      ? raw.auditLog.slice(0, 100).filter(function (a) { return a && typeof a === 'object'; }).map(function (a) {
          return {
            id: a.id ? String(a.id) : createId('log'),
            timestamp: String(a.timestamp || nowIso()),
            action: String(a.action || ''),
            summary: String(a.summary || '')
          };
        })
      : [];

    return {
      version: 1,
      customers: customers,
      tags: tags,
      customFields: customFields,
      enabledModules: mergedModules,
      customModules: customModules,
      reminders: reminders,
      auditLog: auditLog
    };
  }

  var APP_TOKEN = (function () {
    var m = document.querySelector('meta[name="app-token"]');
    return m ? String(m.getAttribute('content') || '') : '';
  })();
  var desktopApiAvailable = false;
  var pendingSaveChain = Promise.resolve();

  function updateStorageModeLabel() {
    var el = document.getElementById('storageModeText');
    if (!el) return;
    if (desktopApiAvailable) {
      el.textContent = '本機檔案自動存檔（data\\customers_data.json）';
    } else {
      el.textContent = '資料儲存於本機瀏覽器（網頁模式）';
    }
  }

  function syncToDesktopFile(serializedJson) {
    if (!desktopApiAvailable) return;
    pendingSaveChain = pendingSaveChain.then(function () {
      return fetch('/api/data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-App-Token': APP_TOKEN
        },
        body: serializedJson
      }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
      });
    }).catch(function () {
      showToast('同步寫入本機檔案失敗，請立即點擊「快速匯出備份」保留資料！', 'error');
    });
  }

  function loadState() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        state = normalizeState(JSON.parse(saved));
      } else {
        state = createDefaultState();
      }
    } catch (err) {
      state = createDefaultState();
      showToast('讀取本機資料失敗，已使用預設狀態', 'warning');
    }
  }

  async function initStorageAndLoad() {
    loadState();
    updateStorageModeLabel();

    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
      return;
    }

    try {
      var healthRes = await fetch('/api/health', { cache: 'no-store' });
      if (!healthRes.ok) return;
      var health = await healthRes.json();
      if (!health || !health.ok) return;

      desktopApiAvailable = true;
      updateStorageModeLabel();

      var dataRes = await fetch('/api/data', {
        cache: 'no-store',
        headers: { 'X-App-Token': APP_TOKEN }
      });
      if (!dataRes.ok) return;
      var payload = await dataRes.json();
      if (payload && payload.exists && payload.data) {
        state = normalizeState(payload.data);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (ignore) {}
      } else if (state.customers.length > 0 || state.customFields.length > 0 || state.customModules.length > 0) {
        syncToDesktopFile(JSON.stringify(state));
      }
    } catch (err) {
      desktopApiAvailable = false;
      updateStorageModeLabel();
    }
  }

  function saveState() {
    var serialized = JSON.stringify(state);
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch (err) {
      if (!desktopApiAvailable) {
        showToast('儲存空間已滿或瀏覽器限制本機儲存，請立即匯出 JSON 備份！', 'error');
        return false;
      }
    }
    if (desktopApiAvailable) {
      syncToDesktopFile(serialized);
    }
    return true;
  }

  function appendAuditLog(actionTitle, summaryText) {
    state.auditLog.unshift({
      id: createId('log'),
      timestamp: nowIso(),
      action: actionTitle,
      summary: summaryText
    });
    if (state.auditLog.length > 100) {
      state.auditLog = state.auditLog.slice(0, 100);
    }
  }

  /* -------------------------------------------------------------------------- */
  /*                    Mandatory Approval Guard (Gatekeeper)                   */
  /* -------------------------------------------------------------------------- */

  /**
   * Every modification, deletion, or cross-record mutation MUST await requestApproval().
   * Returns Promise<boolean>.
   */
  function requestApproval(options) {
    return new Promise(function (resolve) {
      if (approvalPendingResolve) {
        approvalPendingResolve(false);
        approvalPendingResolve = null;
      }
      approvalPendingResolve = resolve;

      var modal = document.getElementById('approvalModal');
      var card = document.getElementById('approvalCard');
      var badge = document.getElementById('approvalRiskBadge');
      var titleEl = document.getElementById('approvalTitle');
      var descEl = document.getElementById('approvalDescription');
      var detailsEl = document.getElementById('approvalDetails');
      var highRiskBox = document.getElementById('approvalHighRiskBox');
      var highRiskCheck = document.getElementById('approvalHighRiskCheck');
      var btnConfirm = document.getElementById('btnApprovalConfirm');

      var riskLevel = options.riskLevel || 'modify';
      var isHighRisk = !!options.highRisk || riskLevel === 'high';

      card.classList.toggle('is-high-risk', isHighRisk);

      badge.className = 'risk-badge ' + (
        riskLevel === 'high' ? 'risk-high' :
        riskLevel === 'cross-data' ? 'risk-cross-data' : 'risk-modify'
      );
      badge.textContent =
        riskLevel === 'high' ? '高風險操作（刪除 / 覆蓋）' :
        riskLevel === 'cross-data' ? '跨資料影響確認' : '資料修改確認';

      titleEl.textContent = options.title || '需要您的允許才能繼續';
      descEl.textContent = options.description || '此操作將會更動現有資料，請確認以下明細後再允許繼續下一步。';

      var details = Array.isArray(options.details) ? options.details : [];
      if (details.length === 0) {
        detailsEl.innerHTML = '<div class="diff-row"><span class="diff-note">無額外變更明細</span></div>';
      } else {
        detailsEl.innerHTML = details.map(function (item) {
          var html = '<div class="diff-row">';
          if (item.label) {
            html += '<div class="diff-label">' + escapeHtml(item.label) + '</div>';
          }
          if (item.before !== undefined || item.after !== undefined) {
            html += '<div class="diff-values">';
            if (item.before !== undefined) {
              html += '<span class="diff-before">' + escapeHtml(item.before || '（空白）') + '</span>';
            }
            if (item.before !== undefined && item.after !== undefined) {
              html += '<span aria-hidden="true">→</span>';
            }
            if (item.after !== undefined) {
              html += '<span class="diff-after">' + escapeHtml(item.after || '（空白）') + '</span>';
            }
            html += '</div>';
          }
          if (item.note) {
            html += '<div class="diff-note">' + escapeHtml(item.note) + '</div>';
          }
          html += '</div>';
          return html;
        }).join('');
      }

      if (isHighRisk) {
        highRiskBox.classList.remove('hidden');
        highRiskCheck.checked = false;
        btnConfirm.disabled = true;
        btnConfirm.className = 'btn btn-danger';
      } else {
        highRiskBox.classList.add('hidden');
        highRiskCheck.checked = false;
        btnConfirm.disabled = false;
        btnConfirm.className = 'btn btn-primary';
      }

      modal.classList.remove('hidden');
      document.getElementById('btnApprovalCancel').focus();
    });
  }

  function resolveApproval(approved, auditMeta) {
    var modal = document.getElementById('approvalModal');
    modal.classList.add('hidden');
    var resolver = approvalPendingResolve;
    approvalPendingResolve = null;
    if (approved && auditMeta) {
      appendAuditLog(auditMeta.action, auditMeta.summary);
    }
    if (resolver) resolver(approved);
  }

  /* -------------------------------------------------------------------------- */
  /*                               Data Helpers                                 */
  /* -------------------------------------------------------------------------- */

  function getCustomerById(id) {
    return state.customers.find(function (c) { return c.id === id; }) || null;
  }

  function getTagById(id) {
    return state.tags.find(function (t) { return t.id === id; }) || null;
  }

  function getCustomFieldById(id) {
    return state.customFields.find(function (f) { return f.id === id; }) || null;
  }

  function getCustomModuleById(id) {
    return state.customModules.find(function (m) { return m.id === id; }) || null;
  }

  function formatTagNames(tagIds) {
    if (!Array.isArray(tagIds) || tagIds.length === 0) return '（無標籤）';
    return tagIds
      .map(function (id) {
        var t = getTagById(id);
        return t ? t.name : null;
      })
      .filter(Boolean)
      .join('、') || '（無標籤）';
  }

  function countCustomersUsingTag(tagId) {
    return state.customers.filter(function (c) {
      return Array.isArray(c.tagIds) && c.tagIds.indexOf(tagId) !== -1;
    }).length;
  }

  function countCustomersWithCustomField(fieldId) {
    return state.customers.filter(function (c) {
      var val = c.customValues && c.customValues[fieldId];
      return val !== undefined && val !== null && String(val).trim() !== '';
    }).length;
  }

  function getCustomerReminders(customerId) {
    return state.reminders.filter(function (r) { return r.customerId === customerId; });
  }

  /* -------------------------------------------------------------------------- */
  /*                               Rendering Core                               */
  /* -------------------------------------------------------------------------- */

  function renderAll() {
    renderSidebar();
    renderMainView();
    if (ui.selectedCustomerId) {
      var c = getCustomerById(ui.selectedCustomerId);
      if (c) {
        renderDrawer(c);
      } else {
        closeDrawer();
      }
    }
  }

  function renderSidebar() {
    var countEl = document.getElementById('navCustomerCount');
    if (countEl) countEl.textContent = String(state.customers.length);

    var navCustomers = document.getElementById('navCustomers');
    if (navCustomers) {
      navCustomers.classList.toggle('active', ui.activeView === 'customers');
    }

    var extList = document.getElementById('extensionNavList');
    if (!extList) return;

    var html = '';

    // Built-in modules with sidebar views
    FeatureRegistry.forEach(function (mod) {
      if (!mod.hasSidebarView || !state.enabledModules[mod.id]) return;
      var active = ui.activeView === mod.viewId;
      var badgeHtml = '';
      if (mod.id === 'reminders') {
        var pendingCount = state.reminders.filter(function (r) { return !r.done; }).length;
        badgeHtml = '<span class="nav-badge">' + pendingCount + '</span>';
      } else if (mod.id === 'transactions') {
        var totalTx = state.customers.reduce(function (sum, c) { return sum + (c.transactions ? c.transactions.length : 0); }, 0);
        badgeHtml = '<span class="nav-badge">' + totalTx + '</span>';
      }
      html += '<button type="button" class="nav-item' + (active ? ' active' : '') + '" data-nav-view="' + escapeHtml(mod.viewId) + '">' +
        '<span class="nav-label">' + escapeHtml(mod.icon + ' ' + mod.name.replace('面板', '').replace('追蹤', '').replace('消費與', '')) + '</span>' +
        badgeHtml +
        '</button>';
    });

    // User-created custom modules
    state.customModules.forEach(function (mod) {
      var active = ui.activeView === 'customModule' && ui.activeCustomModuleId === mod.id;
      var count = Array.isArray(mod.items) ? mod.items.length : 0;
      html += '<button type="button" class="nav-item' + (active ? ' active' : '') + '" data-nav-custom-module="' + escapeHtml(mod.id) + '">' +
        '<span class="nav-label">' + escapeHtml(mod.icon + ' ' + mod.name) + '</span>' +
        '<span class="nav-badge">' + count + '</span>' +
        '</button>';
    });

    extList.innerHTML = html;
  }

  function renderMainView() {
    var views = ['viewCustomers', 'viewReminders', 'viewTransactions', 'viewStats', 'viewCustomModule'];
    views.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });

    if (ui.activeView === 'reminders' && state.enabledModules.reminders) {
      document.getElementById('viewReminders').classList.remove('hidden');
      renderRemindersView();
    } else if (ui.activeView === 'transactions' && state.enabledModules.transactions) {
      document.getElementById('viewTransactions').classList.remove('hidden');
      renderTransactionsView();
    } else if (ui.activeView === 'stats' && state.enabledModules.stats) {
      document.getElementById('viewStats').classList.remove('hidden');
      renderStatsView();
    } else if (ui.activeView === 'customModule' && getCustomModuleById(ui.activeCustomModuleId)) {
      document.getElementById('viewCustomModule').classList.remove('hidden');
      renderCustomModuleView(getCustomModuleById(ui.activeCustomModuleId));
    } else {
      ui.activeView = 'customers';
      document.getElementById('viewCustomers').classList.remove('hidden');
      renderCustomersView();
    }
  }

  /* -------------------------------------------------------------------------- */
  /*                           Customers List View                              */
  /* -------------------------------------------------------------------------- */

  function getFilteredSortedCustomers() {
    var q = ui.searchQuery.trim().toLowerCase();
    var tagFilter = ui.activeTagFilter;

    var list = state.customers.filter(function (c) {
      if (tagFilter !== 'ALL') {
        if (!Array.isArray(c.tagIds) || c.tagIds.indexOf(tagFilter) === -1) return false;
      }
      if (!q) return true;

      var tagNames = (c.tagIds || []).map(function (tid) {
        var t = getTagById(tid);
        return t ? t.name : '';
      }).join(' ');

      var customTexts = state.customFields.map(function (f) {
        return c.customValues && c.customValues[f.id] ? String(c.customValues[f.id]) : '';
      }).join(' ');

      var haystack = [
        c.name, c.phone, c.email, c.line, c.company, c.address, c.notes, tagNames, customTexts
      ].join(' ').toLowerCase();

      return haystack.indexOf(q) !== -1;
    });

    list.sort(function (a, b) {
      if (ui.sortBy === 'nameAsc') {
        return a.name.localeCompare(b.name, 'zh-Hant');
      }
      if (ui.sortBy === 'createdDesc') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

    return list;
  }

  function renderCustomersView() {
    // Summary bar (controlled by stats module)
    var summaryBar = document.getElementById('customerSummaryBar');
    if (state.enabledModules.stats) {
      summaryBar.classList.remove('hidden');
      var now = new Date();
      var thisMonthPrefix = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
      var monthNew = state.customers.filter(function (c) {
        return String(c.createdAt || '').slice(0, 7) === thisMonthPrefix;
      }).length;
      var vipTag = state.tags.find(function (t) { return t.name.indexOf('VIP') !== -1; }) || state.tags[0];
      var vipCount = vipTag ? countCustomersUsingTag(vipTag.id) : 0;
      var pendingReminders = state.reminders.filter(function (r) { return !r.done; }).length;

      summaryBar.innerHTML =
        '<div class="summary-card">' +
          '<div class="summary-label">總客戶數</div>' +
          '<div class="summary-value">' + state.customers.length + '</div>' +
          '<div class="summary-sub">已儲存在本機</div>' +
        '</div>' +
        '<div class="summary-card">' +
          '<div class="summary-label">' + escapeHtml(vipTag ? vipTag.name : '重點客戶') + '</div>' +
          '<div class="summary-value">' + vipCount + '</div>' +
          '<div class="summary-sub">依標籤分類統計</div>' +
        '</div>' +
        '<div class="summary-card">' +
          '<div class="summary-label">本月新增</div>' +
          '<div class="summary-value">' + monthNew + '</div>' +
          '<div class="summary-sub">' + escapeHtml(thisMonthPrefix) + '</div>' +
        '</div>' +
        '<div class="summary-card">' +
          '<div class="summary-label">待辦回訪提醒</div>' +
          '<div class="summary-value">' + (state.enabledModules.reminders ? pendingReminders : '未啟用') + '</div>' +
          '<div class="summary-sub">' + (state.enabledModules.reminders ? '尚未完成的追蹤' : '可於設定中開啟') + '</div>' +
        '</div>';
    } else {
      summaryBar.classList.add('hidden');
    }

    // Tag filter chips
    var tagBar = document.getElementById('tagFilterBar');
    var chipsHtml = '<button type="button" class="filter-chip' + (ui.activeTagFilter === 'ALL' ? ' active' : '') + '" data-tag-filter="ALL">全部 (' + state.customers.length + ')</button>';
    state.tags.forEach(function (t) {
      var cnt = countCustomersUsingTag(t.id);
      var active = ui.activeTagFilter === t.id;
      chipsHtml += '<button type="button" class="filter-chip' + (active ? ' active' : '') + '" data-tag-filter="' + escapeHtml(t.id) + '">' +
        '<span class="tag-dot" style="background:' + escapeHtml(t.color) + '"></span>' +
        escapeHtml(t.name) + ' (' + cnt + ')' +
        '</button>';
    });
    tagBar.innerHTML = chipsHtml;

    var filtered = getFilteredSortedCustomers();
    var statusLine = document.getElementById('listStatusLine');
    var grid = document.getElementById('customerList');
    var emptyState = document.getElementById('customerEmptyState');

    if (state.customers.length === 0) {
      statusLine.textContent = '';
      grid.innerHTML = '';
      emptyState.classList.remove('hidden');
      document.getElementById('emptyStateTitle').textContent = '尚未建立任何客戶資料';
      document.getElementById('emptyStateDesc').textContent = '您可以立即新增第一位客戶，或先載入範例資料來體驗各項功能與安全確認機制。';
      document.getElementById('btnLoadSampleData').classList.remove('hidden');
      return;
    }

    if (filtered.length === 0) {
      statusLine.textContent = '找不到符合條件的客戶資料（共 0 筆）';
      grid.innerHTML = '';
      emptyState.classList.remove('hidden');
      document.getElementById('emptyStateTitle').textContent = '沒有符合搜尋或篩選條件的客戶';
      document.getElementById('emptyStateDesc').textContent = '請嘗試調整搜尋關鍵字或切換為「全部」標籤。';
      document.getElementById('btnLoadSampleData').classList.add('hidden');
      return;
    }

    emptyState.classList.add('hidden');
    statusLine.textContent = '顯示 ' + filtered.length + ' 筆客戶資料（總計 ' + state.customers.length + ' 筆）';

    grid.innerHTML = filtered.map(function (c) {
      var initial = c.name ? c.name.trim().charAt(0) : '客';
      var tagsHtml = (c.tagIds || []).map(function (tid) {
        var t = getTagById(tid);
        if (!t) return '';
        return '<span class="tag-badge" style="color:' + escapeHtml(t.color) + ';background:' + escapeHtml(t.color) + '18;border-color:' + escapeHtml(t.color) + '44">' +
          '<span class="tag-dot" style="background:' + escapeHtml(t.color) + '"></span>' +
          escapeHtml(t.name) +
          '</span>';
      }).join('');

      var interactionCount = (c.interactions || []).length;
      var reminderCount = getCustomerReminders(c.id).filter(function (r) { return !r.done; }).length;

      return '<article class="customer-card" data-customer-id="' + escapeHtml(c.id) + '" tabindex="0">' +
        '<div class="customer-card-top">' +
          '<div class="customer-avatar">' + escapeHtml(initial) + '</div>' +
          '<div class="customer-name-wrap">' +
            '<h3 class="customer-card-name">' + escapeHtml(c.name) + '</h3>' +
            '<div class="customer-card-company">' + escapeHtml(c.company || '未填寫公司 / 職稱') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="customer-card-info">' +
          '<div class="info-line">📞 ' + escapeHtml(c.phone || '未填寫電話') + '</div>' +
          '<div class="info-line">💬 ' + escapeHtml(c.line || c.email || '未填寫 LINE / 信箱') + '</div>' +
        '</div>' +
        (tagsHtml ? '<div class="customer-card-tags">' + tagsHtml + '</div>' : '') +
        '<div class="customer-card-footer">' +
          '<span>更新：' + escapeHtml(formatDateOnly(c.updatedAt)) + '</span>' +
          '<span>' +
            (state.enabledModules.interactions ? '互動 ' + interactionCount + ' 筆' : '') +
            (state.enabledModules.interactions && state.enabledModules.reminders ? ' · ' : '') +
            (state.enabledModules.reminders ? '待辦 ' + reminderCount : '') +
          '</span>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  /* -------------------------------------------------------------------------- */
  /*                        Customer Detail Drawer                              */
  /* -------------------------------------------------------------------------- */

  function openDrawer(customerId) {
    var c = getCustomerById(customerId);
    if (!c) return;
    ui.selectedCustomerId = customerId;
    ui.editingInteractionId = null;
    ui.editingTransactionId = null;
    ui.editingReminderId = null;
    renderDrawer(c);
    document.getElementById('drawerBackdrop').classList.remove('hidden');
    document.getElementById('customerDetailDrawer').classList.remove('hidden');
  }

  function closeDrawer() {
    ui.selectedCustomerId = null;
    document.getElementById('drawerBackdrop').classList.add('hidden');
    document.getElementById('customerDetailDrawer').classList.add('hidden');
  }

  function renderDrawer(c) {
    document.getElementById('drawerAvatar').textContent = c.name ? c.name.trim().charAt(0) : '客';
    document.getElementById('drawerCustomerName').textContent = c.name;
    document.getElementById('drawerCustomerSubtitle').textContent =
      (c.company ? c.company + ' · ' : '') + '建立於 ' + formatDateOnly(c.createdAt);

    var tagsHtml = (c.tagIds || []).map(function (tid) {
      var t = getTagById(tid);
      if (!t) return '';
      return '<span class="tag-badge" style="color:' + escapeHtml(t.color) + ';background:' + escapeHtml(t.color) + '18;border-color:' + escapeHtml(t.color) + '44">' +
        escapeHtml(t.name) + '</span>';
    }).join('') || '<span class="manage-row-meta">尚未設定標籤</span>';

    var customFieldsHtml = '';
    if (state.customFields.length === 0) {
      customFieldsHtml = '<div class="manage-row-meta">尚未建立自訂欄位，可點擊右上角 ⚙️ 設定新增。</div>';
    } else {
      customFieldsHtml = '<div class="detail-kv-grid">' + state.customFields.map(function (f) {
        var val = c.customValues && c.customValues[f.id];
        return '<div class="detail-kv' + (f.type === 'textarea' ? ' detail-kv-full' : '') + '">' +
          '<span class="detail-k">' + escapeHtml(f.name) + '</span>' +
          '<span class="detail-v">' + escapeHtml(val || '—') + '</span>' +
          '</div>';
      }).join('') + '</div>';
    }

    var bodyHtml = '';

    // Section 1: Basic Info
    bodyHtml += '<section class="drawer-section">' +
      '<div class="drawer-section-header"><h3 class="drawer-section-title">👤 基本聯絡資料</h3></div>' +
      '<div class="detail-kv-grid">' +
        '<div class="detail-kv"><span class="detail-k">聯絡電話</span><span class="detail-v">' + escapeHtml(c.phone || '—') + '</span></div>' +
        '<div class="detail-kv"><span class="detail-k">電子信箱</span><span class="detail-v">' + escapeHtml(c.email || '—') + '</span></div>' +
        '<div class="detail-kv"><span class="detail-k">LINE / 通訊帳號</span><span class="detail-v">' + escapeHtml(c.line || '—') + '</span></div>' +
        '<div class="detail-kv"><span class="detail-k">生日</span><span class="detail-v">' + escapeHtml(c.birthday || '—') + '</span></div>' +
        '<div class="detail-kv detail-kv-full"><span class="detail-k">聯絡地址</span><span class="detail-v">' + escapeHtml(c.address || '—') + '</span></div>' +
        '<div class="detail-kv detail-kv-full"><span class="detail-k">客戶標籤</span><div class="customer-card-tags">' + tagsHtml + '</div></div>' +
        '<div class="detail-kv detail-kv-full"><span class="detail-k">備註</span><span class="detail-v">' + escapeHtml(c.notes || '—') + '</span></div>' +
      '</div>' +
    '</section>';

    // Section 2: Custom Fields
    bodyHtml += '<section class="drawer-section">' +
      '<div class="drawer-section-header">' +
        '<h3 class="drawer-section-title">📝 自訂欄位</h3>' +
        '<button type="button" class="link-btn" data-open-settings-tab="tab-fields">+ 管理欄位</button>' +
      '</div>' +
      customFieldsHtml +
    '</section>';

    // Section 3: Interactions Module
    if (state.enabledModules.interactions) {
      var interactionsHtml = (c.interactions || []).map(function (item) {
        if (ui.editingInteractionId === item.id) {
          return '<div class="timeline-item">' +
            '<div class="timeline-item-main">' +
              '<div class="inline-add-form" style="margin-bottom:0">' +
                '<select class="select-input" id="editIntChannel_' + escapeHtml(item.id) + '" style="width:110px">' +
                  ['通話', 'LINE', '見面', 'Email', '其他'].map(function (ch) {
                    return '<option value="' + ch + '"' + (item.channel === ch ? ' selected' : '') + '>' + ch + '</option>';
                  }).join('') +
                '</select>' +
                '<input type="text" class="text-input" id="editIntNote_' + escapeHtml(item.id) + '" value="' + escapeHtml(item.note) + '" style="flex:1;min-width:160px" />' +
                '<button type="button" class="btn btn-primary btn-sm" data-save-interaction="' + escapeHtml(item.id) + '">儲存修改</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="interaction">取消</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }
        return '<div class="timeline-item">' +
          '<div class="timeline-item-main">' +
            '<div class="timeline-item-meta">' + escapeHtml(item.channel || '互動') + ' · ' + escapeHtml(formatDateTime(item.createdAt)) + '</div>' +
            '<div class="detail-v">' + escapeHtml(item.note) + '</div>' +
          '</div>' +
          '<div class="timeline-item-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-edit-interaction="' + escapeHtml(item.id) + '">編輯</button>' +
            '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-interaction="' + escapeHtml(item.id) + '">刪除</button>' +
          '</div>' +
        '</div>';
      }).join('') || '<div class="manage-row-meta">尚無互動紀錄</div>';

      bodyHtml += '<section class="drawer-section">' +
        '<div class="drawer-section-header"><h3 class="drawer-section-title">📝 互動紀錄</h3></div>' +
        '<form id="drawerAddInteractionForm" class="inline-add-form">' +
          '<select id="newIntChannel" class="select-input" style="width:105px">' +
            '<option value="通話">通話</option>' +
            '<option value="LINE">LINE</option>' +
            '<option value="見面">見面</option>' +
            '<option value="Email">Email</option>' +
            '<option value="其他">其他</option>' +
          '</select>' +
          '<input type="text" id="newIntNote" class="text-input" placeholder="輸入本次聯繫內容..." style="flex:1;min-width:180px" required />' +
          '<button type="submit" class="btn btn-primary btn-sm">+ 新增</button>' +
        '</form>' +
        '<div class="timeline-list">' + interactionsHtml + '</div>' +
      '</section>';
    }

    // Section 4: Reminders Module
    if (state.enabledModules.reminders) {
      var custReminders = getCustomerReminders(c.id);
      var remindersHtml = custReminders.map(function (r) {
        if (ui.editingReminderId === r.id) {
          return '<div class="timeline-item">' +
            '<div class="timeline-item-main">' +
              '<div class="inline-add-form" style="margin-bottom:0">' +
                '<input type="date" class="text-input" id="editRemDate_' + escapeHtml(r.id) + '" value="' + escapeHtml(r.dueDate) + '" style="width:145px" />' +
                '<input type="text" class="text-input" id="editRemText_' + escapeHtml(r.id) + '" value="' + escapeHtml(r.text) + '" style="flex:1;min-width:150px" />' +
                '<button type="button" class="btn btn-primary btn-sm" data-save-reminder="' + escapeHtml(r.id) + '">儲存修改</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="reminder">取消</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }
        return '<div class="timeline-item">' +
          '<div class="timeline-item-main">' +
            '<div class="timeline-item-meta">到期日：' + escapeHtml(r.dueDate || '未指定') + ' · ' + (r.done ? '✅ 已完成' : '⏳ 待處理') + '</div>' +
            '<div class="detail-v" style="' + (r.done ? 'text-decoration:line-through;color:var(--text-muted)' : '') + '">' + escapeHtml(r.text) + '</div>' +
          '</div>' +
          '<div class="timeline-item-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-toggle-reminder="' + escapeHtml(r.id) + '">' + (r.done ? '重開' : '完成') + '</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-edit-reminder="' + escapeHtml(r.id) + '">編輯</button>' +
            '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-reminder="' + escapeHtml(r.id) + '">刪除</button>' +
          '</div>' +
        '</div>';
      }).join('') || '<div class="manage-row-meta">尚無回訪提醒</div>';

      bodyHtml += '<section class="drawer-section">' +
        '<div class="drawer-section-header"><h3 class="drawer-section-title">📅 回訪提醒</h3></div>' +
        '<form id="drawerAddReminderForm" class="inline-add-form">' +
          '<input type="date" id="newRemDate" class="text-input" style="width:145px" required />' +
          '<input type="text" id="newRemText" class="text-input" placeholder="例如：追蹤報價單回覆..." style="flex:1;min-width:160px" required />' +
          '<button type="submit" class="btn btn-primary btn-sm">+ 新增</button>' +
        '</form>' +
        '<div class="timeline-list">' + remindersHtml + '</div>' +
      '</section>';
    }

    // Section 5: Transactions Module
    if (state.enabledModules.transactions) {
      var txSum = (c.transactions || []).reduce(function (sum, tx) { return sum + (Number(tx.amount) || 0); }, 0);
      var txHtml = (c.transactions || []).map(function (tx) {
        if (ui.editingTransactionId === tx.id) {
          return '<div class="timeline-item">' +
            '<div class="timeline-item-main">' +
              '<div class="inline-add-form" style="margin-bottom:0">' +
                '<input type="date" class="text-input" id="editTxDate_' + escapeHtml(tx.id) + '" value="' + escapeHtml(tx.date) + '" style="width:140px" />' +
                '<input type="text" class="text-input" id="editTxItem_' + escapeHtml(tx.id) + '" value="' + escapeHtml(tx.title) + '" style="flex:1;min-width:130px" />' +
                '<input type="number" class="text-input" id="editTxAmount_' + escapeHtml(tx.id) + '" value="' + escapeHtml(tx.amount) + '" style="width:110px" />' +
                '<button type="button" class="btn btn-primary btn-sm" data-save-transaction="' + escapeHtml(tx.id) + '">儲存修改</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="transaction">取消</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }
        return '<div class="timeline-item">' +
          '<div class="timeline-item-main">' +
            '<div class="timeline-item-meta">' + escapeHtml(tx.date || '—') + ' · ' + escapeHtml(formatCurrency(tx.amount)) + '</div>' +
            '<div class="detail-v">' + escapeHtml(tx.title) + '</div>' +
          '</div>' +
          '<div class="timeline-item-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-edit-transaction="' + escapeHtml(tx.id) + '">編輯</button>' +
            '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-transaction="' + escapeHtml(tx.id) + '">刪除</button>' +
          '</div>' +
        '</div>';
      }).join('') || '<div class="manage-row-meta">尚無消費與交易紀錄</div>';

      bodyHtml += '<section class="drawer-section">' +
        '<div class="drawer-section-header">' +
          '<h3 class="drawer-section-title">💰 交易紀錄</h3>' +
          '<span class="manage-row-meta">累計：<strong>' + escapeHtml(formatCurrency(txSum)) + '</strong></span>' +
        '</div>' +
        '<form id="drawerAddTransactionForm" class="inline-add-form">' +
          '<input type="date" id="newTxDate" class="text-input" style="width:140px" required />' +
          '<input type="text" id="newTxTitle" class="text-input" placeholder="購買項目 / 服務內容" style="flex:1;min-width:140px" required />' +
          '<input type="number" id="newTxAmount" class="text-input" placeholder="金額" style="width:110px" required min="0" />' +
          '<button type="submit" class="btn btn-primary btn-sm">+ 新增</button>' +
        '</form>' +
        '<div class="timeline-list">' + txHtml + '</div>' +
      '</section>';
    }

    document.getElementById('drawerBody').innerHTML = bodyHtml;

    // Default dates for quick add forms
    var newRemDate = document.getElementById('newRemDate');
    if (newRemDate) newRemDate.value = new Date().toISOString().slice(0, 10);
    var newTxDate = document.getElementById('newTxDate');
    if (newTxDate) newTxDate.value = new Date().toISOString().slice(0, 10);
  }

  /* -------------------------------------------------------------------------- */
  /*                        Extension & Custom Views                            */
  /* -------------------------------------------------------------------------- */

  function renderRemindersView() {
    var container = document.getElementById('viewReminders');
    var sorted = state.reminders.slice().sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return String(a.dueDate || '').localeCompare(String(b.dueDate || ''));
    });

    var customerOptions = state.customers.map(function (c) {
      return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>';
    }).join('');

    var rowsHtml = sorted.map(function (r) {
      var c = getCustomerById(r.customerId);
      var custName = c ? c.name : '（已刪除客戶）';
      return '<div class="manage-row">' +
        '<div class="manage-row-info">' +
          '<span style="font-size:18px">' + (r.done ? '✅' : '⏳') + '</span>' +
          '<div>' +
            '<div style="font-weight:700;' + (r.done ? 'text-decoration:line-through;color:var(--text-muted)' : '') + '">' + escapeHtml(r.text) + '</div>' +
            '<div class="manage-row-meta">客戶：<button type="button" class="link-btn" data-open-customer="' + escapeHtml(r.customerId) + '">' + escapeHtml(custName) + '</button> · 到期日：' + escapeHtml(r.dueDate || '未指定') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="manage-row-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-global-toggle-reminder="' + escapeHtml(r.id) + '">' + (r.done ? '重開' : '標記完成') + '</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm" data-global-delete-reminder="' + escapeHtml(r.id) + '">刪除</button>' +
        '</div>' +
      '</div>';
    }).join('') || '<div class="manage-row-meta">目前沒有任何回訪提醒。</div>';

    container.innerHTML =
      '<div class="view-header"><div><h2>📅 回訪提醒追蹤</h2><p>集中檢視所有客戶的待辦與已完成回訪事項（變更或刪除需經您允許）。</p></div></div>' +
      '<div class="panel-card">' +
        (state.customers.length > 0 ?
          '<form id="globalAddReminderForm" class="inline-add-form">' +
            '<select id="globalRemCustomer" class="select-input" style="width:180px" required>' + customerOptions + '</select>' +
            '<input type="date" id="globalRemDate" class="text-input" style="width:150px" value="' + new Date().toISOString().slice(0, 10) + '" required />' +
            '<input type="text" id="globalRemText" class="text-input" placeholder="輸入提醒內容..." style="flex:1;min-width:180px" required />' +
            '<button type="submit" class="btn btn-primary btn-sm">+ 新增提醒</button>' +
          '</form>' :
          '<div class="manage-row-meta" style="margin-bottom:12px">請先新增客戶資料，即可在此建立回訪提醒。</div>'
        ) +
        '<div class="manage-list">' + rowsHtml + '</div>' +
      '</div>';
  }

  function renderTransactionsView() {
    var container = document.getElementById('viewTransactions');
    var allTx = [];
    state.customers.forEach(function (c) {
      (c.transactions || []).forEach(function (tx) {
        allTx.push({
          id: tx.id,
          customerId: c.id,
          customerName: c.name,
          date: tx.date,
          title: tx.title,
          amount: Number(tx.amount) || 0
        });
      });
    });

    allTx.sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });

    var totalAmount = allTx.reduce(function (sum, tx) { return sum + tx.amount; }, 0);

    var rowsHtml = allTx.map(function (tx) {
      return '<div class="manage-row">' +
        '<div class="manage-row-info">' +
          '<span style="font-size:18px">💰</span>' +
          '<div>' +
            '<div style="font-weight:700">' + escapeHtml(tx.title) + '</div>' +
            '<div class="manage-row-meta">客戶：<button type="button" class="link-btn" data-open-customer="' + escapeHtml(tx.customerId) + '">' + escapeHtml(tx.customerName) + '</button> · 日期：' + escapeHtml(tx.date) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="manage-row-actions">' +
          '<strong style="margin-right:8px">' + escapeHtml(formatCurrency(tx.amount)) + '</strong>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-open-customer="' + escapeHtml(tx.customerId) + '">前往管理</button>' +
        '</div>' +
      '</div>';
    }).join('') || '<div class="manage-row-meta">目前尚未記錄任何交易。請點擊任一客戶卡片，在詳細資料內新增交易紀錄。</div>';

    container.innerHTML =
      '<div class="view-header"><div><h2>💰 交易總覽</h2><p>彙總所有客戶的消費與服務金額紀錄。</p></div></div>' +
      '<div class="summary-bar" style="grid-template-columns:repeat(2,minmax(0,1fr))">' +
        '<div class="summary-card"><div class="summary-label">累計交易筆數</div><div class="summary-value">' + allTx.length + '</div></div>' +
        '<div class="summary-card"><div class="summary-label">累計總金額</div><div class="summary-value">' + escapeHtml(formatCurrency(totalAmount)) + '</div></div>' +
      '</div>' +
      '<div class="panel-card"><div class="manage-list">' + rowsHtml + '</div></div>';
  }

  function renderStatsView() {
    var container = document.getElementById('viewStats');
    var total = state.customers.length;

    var tagBarsHtml = state.tags.map(function (t) {
      var cnt = countCustomersUsingTag(t.id);
      var pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
      return '<div class="stat-bar-row">' +
        '<div class="stat-bar-label">' + escapeHtml(t.name) + '</div>' +
        '<div class="stat-bar-track"><div class="stat-bar-fill" style="width:' + pct + '%;background:' + escapeHtml(t.color) + '"></div></div>' +
        '<div class="stat-bar-count">' + cnt + ' 人 (' + pct + '%)</div>' +
      '</div>';
    }).join('');

    var totalInteractions = state.customers.reduce(function (s, c) { return s + (c.interactions ? c.interactions.length : 0); }, 0);
    var totalTxAmount = state.customers.reduce(function (s, c) {
      return s + (c.transactions || []).reduce(function (ss, tx) { return ss + (Number(tx.amount) || 0); }, 0);
    }, 0);

    container.innerHTML =
      '<div class="view-header"><div><h2>📊 統計概覽</h2><p>快速掌握您的客戶規模、標籤分佈與互動狀態。</p></div></div>' +
      '<div class="summary-bar">' +
        '<div class="summary-card"><div class="summary-label">總客戶數</div><div class="summary-value">' + total + '</div></div>' +
        '<div class="summary-card"><div class="summary-label">自訂欄位數</div><div class="summary-value">' + state.customFields.length + '</div></div>' +
        '<div class="summary-card"><div class="summary-label">累計互動紀錄</div><div class="summary-value">' + totalInteractions + '</div></div>' +
        '<div class="summary-card"><div class="summary-label">累計交易金額</div><div class="summary-value">' + escapeHtml(formatCurrency(totalTxAmount)) + '</div></div>' +
      '</div>' +
      '<div class="panel-card">' +
        '<h3 class="section-heading" style="margin-bottom:14px">客戶標籤分佈</h3>' +
        '<div class="stats-bars">' + (tagBarsHtml || '<div class="manage-row-meta">尚無標籤資料</div>') + '</div>' +
      '</div>';
  }

  function renderCustomModuleView(mod) {
    var container = document.getElementById('viewCustomModule');
    var isChecklist = mod.type === 'checklist';

    var itemsHtml = (mod.items || []).map(function (item) {
      if (ui.editingCustomItemId === item.id) {
        return '<div class="manage-row">' +
          '<div class="inline-add-form" style="width:100%;margin-bottom:0">' +
            '<input type="text" class="text-input" id="editCustomItemTitle_' + escapeHtml(item.id) + '" value="' + escapeHtml(item.title) + '" style="flex:1;min-width:150px" />' +
            '<input type="text" class="text-input" id="editCustomItemNote_' + escapeHtml(item.id) + '" value="' + escapeHtml(item.note || '') + '" placeholder="補充內容（選填）" style="flex:1;min-width:150px" />' +
            '<button type="button" class="btn btn-primary btn-sm" data-save-custom-item="' + escapeHtml(item.id) + '">儲存修改</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="customItem">取消</button>' +
          '</div>' +
        '</div>';
      }

      return '<div class="manage-row">' +
        '<div class="manage-row-info">' +
          (isChecklist ? '<span style="font-size:18px">' + (item.done ? '✅' : '⬜') + '</span>' : '<span style="font-size:18px">' + escapeHtml(mod.icon) + '</span>') +
          '<div>' +
            '<div style="font-weight:700;' + (isChecklist && item.done ? 'text-decoration:line-through;color:var(--text-muted)' : '') + '">' + escapeHtml(item.title) + '</div>' +
            (item.note ? '<div class="manage-row-meta" style="white-space:pre-wrap">' + escapeHtml(item.note) + '</div>' : '') +
          '</div>' +
        '</div>' +
        '<div class="manage-row-actions">' +
          (isChecklist ? '<button type="button" class="btn btn-secondary btn-sm" data-toggle-custom-item="' + escapeHtml(item.id) + '">' + (item.done ? '取消完成' : '完成') + '</button>' : '') +
          '<button type="button" class="btn btn-secondary btn-sm" data-edit-custom-item="' + escapeHtml(item.id) + '">編輯</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-custom-item="' + escapeHtml(item.id) + '">刪除</button>' +
        '</div>' +
      '</div>';
    }).join('') || '<div class="manage-row-meta">尚未新增任何項目，請使用上方表單開始建立。</div>';

    container.innerHTML =
      '<div class="view-header">' +
        '<div>' +
          '<h2>' + escapeHtml(mod.icon + ' ' + mod.name) + '</h2>' +
          '<p>' + escapeHtml(mod.description || (isChecklist ? '自訂清單 / 追蹤項目' : '自訂自由筆記板')) + '</p>' +
        '</div>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-open-settings-tab="tab-modules">⚙️ 管理自訂功能</button>' +
      '</div>' +
      '<div class="panel-card">' +
        '<form id="customModuleAddItemForm" class="inline-add-form">' +
          '<input type="text" id="newCustomItemTitle" class="text-input" placeholder="' + (isChecklist ? '輸入項目名稱...' : '輸入標題...') + '" style="flex:1;min-width:180px" required />' +
          '<input type="text" id="newCustomItemNote" class="text-input" placeholder="' + (isChecklist ? '補充說明（選填）' : '內容筆記（選填）') + '" style="flex:1;min-width:200px" />' +
          '<button type="submit" class="btn btn-primary btn-sm">+ 新增項目</button>' +
        '</form>' +
        '<div class="manage-list">' + itemsHtml + '</div>' +
      '</div>';
  }

  /* -------------------------------------------------------------------------- */
  /*                         Add / Edit Customer Modal                          */
  /* -------------------------------------------------------------------------- */

  function openCustomerModal(customerId) {
    var modal = document.getElementById('customerModal');
    var form = document.getElementById('customerForm');
    form.reset();

    var existing = customerId ? getCustomerById(customerId) : null;
    document.getElementById('customerIdInput').value = existing ? existing.id : '';
    document.getElementById('customerModalTitle').textContent = existing ? '編輯客戶資料：' + existing.name : '新增客戶資料';
    document.getElementById('btnSaveCustomer').textContent = existing ? '確認修改內容' : '儲存客戶資料';

    document.getElementById('custName').value = existing ? existing.name : '';
    document.getElementById('custPhone').value = existing ? existing.phone : '';
    document.getElementById('custEmail').value = existing ? existing.email : '';
    document.getElementById('custLine').value = existing ? existing.line : '';
    document.getElementById('custCompany').value = existing ? existing.company : '';
    document.getElementById('custBirthday').value = existing ? existing.birthday : '';
    document.getElementById('custAddress').value = existing ? existing.address : '';
    document.getElementById('custNotes').value = existing ? existing.notes : '';

    // Tags selector
    var selectedTagIds = existing ? existing.tagIds || [] : [];
    var tagsHtml = state.tags.map(function (t) {
      var checked = selectedTagIds.indexOf(t.id) !== -1 ? ' checked' : '';
      return '<label class="tag-check-pill">' +
        '<input type="checkbox" name="custTag" value="' + escapeHtml(t.id) + '"' + checked + ' />' +
        '<span class="tag-dot" style="background:' + escapeHtml(t.color) + '"></span>' +
        '<span>' + escapeHtml(t.name) + '</span>' +
      '</label>';
    }).join('');
    document.getElementById('custTagsSelector').innerHTML = tagsHtml;

    // Dynamic custom fields
    var cfContainer = document.getElementById('customFieldsContainer');
    if (state.customFields.length === 0) {
      cfContainer.innerHTML = '<div class="empty-inline-hint">目前尚未建立自訂欄位。您可以點擊上方「+ 到設定新增更多欄位」，自由擴充想記錄的項目。</div>';
    } else {
      cfContainer.innerHTML = state.customFields.map(function (f) {
        var val = existing && existing.customValues ? (existing.customValues[f.id] || '') : '';
        var inputHtml = '';
        if (f.type === 'textarea') {
          inputHtml = '<textarea class="textarea-input" rows="2" data-custom-field-id="' + escapeHtml(f.id) + '">' + escapeHtml(val) + '</textarea>';
        } else if (f.type === 'select') {
          var opts = Array.isArray(f.options) ? f.options : [];
          inputHtml = '<select class="select-input" data-custom-field-id="' + escapeHtml(f.id) + '">' +
            '<option value="">（請選擇）</option>' +
            opts.map(function (o) {
              return '<option value="' + escapeHtml(o) + '"' + (val === o ? ' selected' : '') + '>' + escapeHtml(o) + '</option>';
            }).join('') +
            '</select>';
        } else {
          var inputType = f.type === 'number' ? 'number' : (f.type === 'date' ? 'date' : 'text');
          inputHtml = '<input type="' + inputType + '" class="text-input" data-custom-field-id="' + escapeHtml(f.id) + '" value="' + escapeHtml(val) + '" />';
        }
        return '<div class="form-group' + (f.type === 'textarea' ? ' form-group-full' : '') + '">' +
          '<label class="form-label">' + escapeHtml(f.name) + '</label>' +
          inputHtml +
        '</div>';
      }).join('');
    }

    modal.classList.remove('hidden');
    document.getElementById('custName').focus();
  }

  function closeModal(modalId) {
    var el = document.getElementById(modalId);
    if (el) el.classList.add('hidden');
  }

  /* -------------------------------------------------------------------------- */
  /*                               Settings Modal                               */
  /* -------------------------------------------------------------------------- */

  function openSettingsModal(initialTabId) {
    renderSettingsModal();
    if (initialTabId) {
      switchSettingsTab(initialTabId);
    }
    document.getElementById('settingsModal').classList.remove('hidden');
  }

  function switchSettingsTab(tabId) {
    document.querySelectorAll('.settings-tab').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
    });
    document.querySelectorAll('.settings-panel').forEach(function (panel) {
      panel.classList.toggle('hidden', panel.id !== tabId);
      panel.classList.toggle('active', panel.id === tabId);
    });
  }

  function renderSettingsModal() {
    renderBuiltinModulesSettings();
    renderModuleIconPicker();
    renderCustomModulesManageList();
    renderCustomFieldsManageList();
    renderTagColorPicker();
    renderTagsManageList();
    renderAuditLogList();
  }

  function renderBuiltinModulesSettings() {
    var container = document.getElementById('builtinModulesList');
    container.innerHTML = FeatureRegistry.map(function (mod) {
      var checked = !!state.enabledModules[mod.id];
      return '<div class="module-toggle-card">' +
        '<div class="module-toggle-info">' +
          '<strong>' + escapeHtml(mod.icon + ' ' + mod.name) + '</strong>' +
          '<small>' + escapeHtml(mod.description) + '</small>' +
        '</div>' +
        '<label class="switch">' +
          '<input type="checkbox" data-toggle-builtin-module="' + escapeHtml(mod.id) + '"' + (checked ? ' checked' : '') + ' />' +
          '<span class="slider"></span>' +
        '</label>' +
      '</div>';
    }).join('');
  }

  function renderModuleIconPicker() {
    var currentIcon = document.getElementById('newModuleIcon').value || '📌';
    document.getElementById('moduleIconPicker').innerHTML = PRESET_MODULE_ICONS.map(function (icon) {
      return '<button type="button" class="icon-choice' + (icon === currentIcon ? ' active' : '') + '" data-pick-module-icon="' + escapeHtml(icon) + '">' + escapeHtml(icon) + '</button>';
    }).join('');
  }

  function renderTagColorPicker() {
    var currentColor = document.getElementById('newTagColor').value || PRESET_TAG_COLORS[0];
    document.getElementById('tagColorPicker').innerHTML = PRESET_TAG_COLORS.map(function (color) {
      return '<button type="button" class="color-choice' + (color === currentColor ? ' active' : '') + '" data-pick-tag-color="' + escapeHtml(color) + '" style="background:' + escapeHtml(color) + '" aria-label="顏色 ' + escapeHtml(color) + '"></button>';
    }).join('');
  }

  function renderCustomModulesManageList() {
    var container = document.getElementById('customModulesManageList');
    if (state.customModules.length === 0) {
      container.innerHTML = '<div class="manage-row-meta">尚未建立自訂功能區塊。</div>';
      return;
    }
    container.innerHTML = state.customModules.map(function (m) {
      if (ui.editingModuleId === m.id) {
        return '<div class="manage-row">' +
          '<div class="inline-add-form" style="width:100%;margin-bottom:0">' +
            '<input type="text" class="text-input" id="editModName_' + escapeHtml(m.id) + '" value="' + escapeHtml(m.name) + '" style="flex:1;min-width:140px" />' +
            '<input type="text" class="text-input" id="editModDesc_' + escapeHtml(m.id) + '" value="' + escapeHtml(m.description || '') + '" placeholder="說明" style="flex:1;min-width:160px" />' +
            '<button type="button" class="btn btn-primary btn-sm" data-save-custom-module="' + escapeHtml(m.id) + '">儲存修改</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="module">取消</button>' +
          '</div>' +
        '</div>';
      }
      var itemCount = Array.isArray(m.items) ? m.items.length : 0;
      return '<div class="manage-row">' +
        '<div class="manage-row-info">' +
          '<span style="font-size:20px">' + escapeHtml(m.icon) + '</span>' +
          '<div>' +
            '<strong>' + escapeHtml(m.name) + '</strong>' +
            '<div class="manage-row-meta">' + (m.type === 'checklist' ? '清單型' : '筆記板') + ' · 共 ' + itemCount + ' 筆項目' + (m.description ? ' · ' + escapeHtml(m.description) : '') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="manage-row-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-edit-custom-module="' + escapeHtml(m.id) + '">編輯</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-custom-module="' + escapeHtml(m.id) + '">刪除</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderCustomFieldsManageList() {
    var container = document.getElementById('customFieldsManageList');
    if (state.customFields.length === 0) {
      container.innerHTML = '<div class="manage-row-meta">尚未新增任何自訂欄位。</div>';
      return;
    }
    container.innerHTML = state.customFields.map(function (f) {
      var usedCount = countCustomersWithCustomField(f.id);
      if (ui.editingFieldId === f.id) {
        return '<div class="manage-row">' +
          '<div class="inline-add-form" style="width:100%;margin-bottom:0">' +
            '<input type="text" class="text-input" id="editFieldName_' + escapeHtml(f.id) + '" value="' + escapeHtml(f.name) + '" style="flex:1;min-width:150px" />' +
            (f.type === 'select' ? '<input type="text" class="text-input" id="editFieldOpts_' + escapeHtml(f.id) + '" value="' + escapeHtml((f.options || []).join(', ')) + '" placeholder="選項（逗號分隔）" style="flex:1;min-width:160px" />' : '') +
            '<button type="button" class="btn btn-primary btn-sm" data-save-custom-field="' + escapeHtml(f.id) + '">儲存修改</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="field">取消</button>' +
          '</div>' +
        '</div>';
      }
      return '<div class="manage-row">' +
        '<div class="manage-row-info">' +
          '<div>' +
            '<strong>' + escapeHtml(f.name) + '</strong>' +
            '<div class="manage-row-meta">類型：' + escapeHtml(FIELD_TYPE_LABELS[f.type] || f.type) +
              (f.type === 'select' ? '（' + escapeHtml((f.options || []).join('、')) + '）' : '') +
              ' · 目前有 <strong>' + usedCount + '</strong> 位客戶已填寫</div>' +
          '</div>' +
        '</div>' +
        '<div class="manage-row-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-edit-custom-field="' + escapeHtml(f.id) + '">重新命名</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-custom-field="' + escapeHtml(f.id) + '">刪除</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderTagsManageList() {
    var container = document.getElementById('tagsManageList');
    container.innerHTML = state.tags.map(function (t) {
      var usedCount = countCustomersUsingTag(t.id);
      if (ui.editingTagId === t.id) {
        return '<div class="manage-row">' +
          '<div class="inline-add-form" style="width:100%;margin-bottom:0">' +
            '<input type="text" class="text-input" id="editTagName_' + escapeHtml(t.id) + '" value="' + escapeHtml(t.name) + '" style="flex:1;min-width:140px" />' +
            '<input type="color" id="editTagColor_' + escapeHtml(t.id) + '" value="' + escapeHtml(t.color) + '" style="height:38px;width:54px;padding:2px;border:1px solid var(--border-strong);border-radius:6px" />' +
            '<button type="button" class="btn btn-primary btn-sm" data-save-tag="' + escapeHtml(t.id) + '">儲存修改</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-cancel-inline-edit="tag">取消</button>' +
          '</div>' +
        '</div>';
      }
      return '<div class="manage-row">' +
        '<div class="manage-row-info">' +
          '<span class="tag-dot" style="width:14px;height:14px;background:' + escapeHtml(t.color) + '"></span>' +
          '<div>' +
            '<strong>' + escapeHtml(t.name) + '</strong>' +
            '<div class="manage-row-meta">目前有 <strong>' + usedCount + '</strong> 位客戶使用此標籤</div>' +
          '</div>' +
        '</div>' +
        '<div class="manage-row-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-edit-tag="' + escapeHtml(t.id) + '">編輯</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm" data-delete-tag="' + escapeHtml(t.id) + '">刪除</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderAuditLogList() {
    var container = document.getElementById('auditLogList');
    if (state.auditLog.length === 0) {
      container.innerHTML = '<div class="audit-row" style="color:var(--text-muted)">尚無核准的修改或刪除紀錄。</div>';
      return;
    }
    container.innerHTML = state.auditLog.map(function (entry) {
      return '<div class="audit-row">' +
        '<span class="audit-time">' + escapeHtml(formatDateTime(entry.timestamp)) + '</span>' +
        '<strong>' + escapeHtml(entry.action) + '</strong> — ' + escapeHtml(entry.summary) +
      '</div>';
    }).join('');
  }

  /* -------------------------------------------------------------------------- */
  /*                              Backup & Export                               */
  /* -------------------------------------------------------------------------- */

  function downloadFile(filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportJsonBackup() {
    var dateStr = new Date().toISOString().slice(0, 10);
    var filename = '客戶資料備份_' + dateStr + '.json';
    downloadFile(filename, JSON.stringify(state, null, 2), 'application/json;charset=utf-8');
    showToast('已匯出完整備份檔：' + filename, 'success');
  }

  function csvEscape(val) {
    var str = val === null || val === undefined ? '' : String(val);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function exportCsvCustomers() {
    var headers = ['姓名', '聯絡電話', '電子信箱', 'LINE / 通訊帳號', '公司 / 職稱', '生日', '聯絡地址', '客戶標籤', '備註'];
    state.customFields.forEach(function (f) {
      headers.push(f.name);
    });
    headers.push('建立時間', '最後更新');

    var rows = [headers.map(csvEscape).join(',')];
    state.customers.forEach(function (c) {
      var line = [
        c.name,
        c.phone,
        c.email,
        c.line,
        c.company,
        c.birthday,
        c.address,
        formatTagNames(c.tagIds),
        c.notes
      ];
      state.customFields.forEach(function (f) {
        line.push(c.customValues && c.customValues[f.id] ? c.customValues[f.id] : '');
      });
      line.push(formatDateTime(c.createdAt), formatDateTime(c.updatedAt));
      rows.push(line.map(csvEscape).join(','));
    });

    var dateStr = new Date().toISOString().slice(0, 10);
    var filename = '客戶名單_' + dateStr + '.csv';
    // UTF-8 BOM (\uFEFF) ensures Chinese text opens cleanly in Windows Excel
    downloadFile(filename, '\uFEFF' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    showToast('已匯出 Excel CSV 名單：' + filename, 'success');
  }

  async function handleImportJsonFile(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      showToast('備份檔超過 20 MB 安全上限，無法匯入', 'error');
      return;
    }
    try {
      var text = await file.text();
      var parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.customers)) {
        showToast('備份檔格式不正確，無法匯入', 'error');
        return;
      }

      var imported = normalizeState(parsed);
      var approved = await requestApproval({
        title: '確認匯入並覆蓋現有資料',
        description: '匯入備份檔將會覆蓋您目前的所有客戶、自訂欄位、標籤與擴充功能資料。請仔細確認後再允許繼續。',
        riskLevel: 'high',
        highRisk: true,
        details: [
          { label: '客戶資料筆數', before: state.customers.length + ' 筆', after: imported.customers.length + ' 筆' },
          { label: '自訂欄位數量', before: state.customFields.length + ' 個', after: imported.customFields.length + ' 個' },
          { label: '標籤數量', before: state.tags.length + ' 個', after: imported.tags.length + ' 個' },
          { label: '自訂擴充功能', before: state.customModules.length + ' 個', after: imported.customModules.length + ' 個' }
        ]
      });

      if (!approved) {
        showToast('已取消匯入備份', 'warning');
        return;
      }

      var prevAudit = state.auditLog.slice();
      state = imported;
      state.auditLog = prevAudit.concat(state.auditLog).slice(0, 100);
      appendAuditLog('匯入還原備份', '匯入 ' + imported.customers.length + ' 筆客戶資料');
      saveState();
      closeDrawer();
      renderAll();
      renderSettingsModal();
      showToast('已成功還原備份資料', 'success');
    } catch (err) {
      showToast('讀取或解析備份檔失敗：' + err.message, 'error');
    }
  }

  /* -------------------------------------------------------------------------- */
  /*                               Sample Data                                  */
  /* -------------------------------------------------------------------------- */

  function buildSampleCustomers() {
    var t = nowIso();
    return [
      {
        id: createId('cust'),
        name: '林佳穎',
        phone: '0912-345-678',
        email: 'jiaying.lin@example.com',
        line: '@jiaying_studio',
        company: '青禾空間設計 創辦人',
        birthday: '1989-05-14',
        address: '台北市大安區仁愛路四段 88 號',
        notes: '偏好簡約自然風格，通常週二下午方便通話聯繫。',
        tagIds: ['tag_vip'],
        customValues: {},
        interactions: [
          { id: createId('int'), channel: '通話', note: '確認年度合作方案細節，客戶表示下週回覆。', createdAt: t }
        ],
        transactions: [
          { id: createId('tx'), date: t.slice(0, 10), title: '年度顧問方案', amount: 36000 }
        ],
        createdAt: t,
        updatedAt: t
      },
      {
        id: createId('cust'),
        name: '張志豪',
        phone: '0933-882-190',
        email: 'hao.chang@example.com',
        line: 'chang_hao_88',
        company: '豐盛食品行 採購經理',
        birthday: '1984-11-02',
        address: '台中市西區公益路 210 號',
        notes: '經由林佳穎介紹，對客製化服務有高度興趣。',
        tagIds: ['tag_lead'],
        customValues: {},
        interactions: [
          { id: createId('int'), channel: 'LINE', note: '已寄送產品型錄與初步報價單。', createdAt: t }
        ],
        transactions: [],
        createdAt: t,
        updatedAt: t
      },
      {
        id: createId('cust'),
        name: '陳美惠',
        phone: '0955-204-771',
        email: 'meihui.chen@example.com',
        line: 'meihui_c',
        company: '個人工作室',
        birthday: '1993-02-22',
        address: '高雄市鼓山區美術東二路 55 號',
        notes: '固定每季訂購，重視準時交貨。',
        tagIds: ['tag_regular'],
        customValues: {},
        interactions: [],
        transactions: [],
        createdAt: t,
        updatedAt: t
      }
    ];
  }

  async function handleLoadSampleData() {
    if (state.customers.length > 0) {
      var approved = await requestApproval({
        title: '確認加入範例客戶資料',
        description: '目前系統內已有客戶資料，加入 3 筆範例客戶會與現有資料合併顯示。',
        riskLevel: 'cross-data',
        highRisk: false,
        details: [
          { label: '現有客戶數', note: state.customers.length + ' 筆' },
          { label: '預計加入範例', note: '3 筆（林佳穎、張志豪、陳美惠）+ 1 筆回訪提醒' }
        ]
      });
      if (!approved) return;
      appendAuditLog('載入範例資料', '新增 3 筆範例客戶資料');
    }

    var samples = buildSampleCustomers();
    state.customers = samples.concat(state.customers);
    state.reminders.unshift({
      id: createId('rem'),
      customerId: samples[1].id,
      dueDate: new Date().toISOString().slice(0, 10),
      text: '跟進張志豪報價單確認狀況',
      done: false,
      createdAt: nowIso()
    });
    saveState();
    renderAll();
    showToast('已載入 3 筆範例客戶資料', 'success');
  }

  /* -------------------------------------------------------------------------- */
  /*                          Mutation Handlers (Guarded)                       */
  /* -------------------------------------------------------------------------- */

  async function handleCustomerFormSubmit(e) {
    e.preventDefault();
    var id = document.getElementById('customerIdInput').value.trim();
    var name = document.getElementById('custName').value.trim();
    if (!name) {
      showToast('請輸入客戶姓名', 'warning');
      document.getElementById('custName').focus();
      return;
    }

    var tagIds = [];
    document.querySelectorAll('input[name="custTag"]:checked').forEach(function (cb) {
      tagIds.push(cb.value);
    });

    var customValues = {};
    document.querySelectorAll('[data-custom-field-id]').forEach(function (el) {
      customValues[el.getAttribute('data-custom-field-id')] = el.value.trim();
    });

    var formData = {
      name: name,
      phone: document.getElementById('custPhone').value.trim(),
      email: document.getElementById('custEmail').value.trim(),
      line: document.getElementById('custLine').value.trim(),
      company: document.getElementById('custCompany').value.trim(),
      birthday: document.getElementById('custBirthday').value.trim(),
      address: document.getElementById('custAddress').value.trim(),
      notes: document.getElementById('custNotes').value.trim(),
      tagIds: tagIds,
      customValues: customValues
    };

    if (!id) {
      // Pure creation: allowed directly
      var now = nowIso();
      var newCustomer = Object.assign({
        id: createId('cust'),
        interactions: [],
        transactions: [],
        createdAt: now,
        updatedAt: now
      }, formData);
      state.customers.unshift(newCustomer);
      saveState();
      closeModal('customerModal');
      renderAll();
      showToast('已新增客戶：' + newCustomer.name, 'success');
      return;
    }

    // Editing an existing customer: compute diff & require approval
    var existing = getCustomerById(id);
    if (!existing) return;

    var diffs = [];
    Object.keys(STANDARD_FIELD_LABELS).forEach(function (key) {
      var oldVal = String(existing[key] || '');
      var newVal = String(formData[key] || '');
      if (oldVal !== newVal) {
        diffs.push({ label: STANDARD_FIELD_LABELS[key], before: oldVal, after: newVal });
      }
    });

    var oldTagsSorted = (existing.tagIds || []).slice().sort().join(',');
    var newTagsSorted = formData.tagIds.slice().sort().join(',');
    if (oldTagsSorted !== newTagsSorted) {
      diffs.push({
        label: '客戶標籤',
        before: formatTagNames(existing.tagIds),
        after: formatTagNames(formData.tagIds)
      });
    }

    state.customFields.forEach(function (f) {
      var oldCf = String((existing.customValues && existing.customValues[f.id]) || '');
      var newCf = String(formData.customValues[f.id] || '');
      if (oldCf !== newCf) {
        diffs.push({ label: '自訂欄位：' + f.name, before: oldCf, after: newCf });
      }
    });

    if (diffs.length === 0) {
      showToast('資料未變動', 'warning');
      closeModal('customerModal');
      return;
    }

    var approved = await requestApproval({
      title: '確認修改客戶資料：' + existing.name,
      description: '您即將修改此位客戶的現有資料，請確認以下變更明細並允許繼續下一步：',
      riskLevel: 'modify',
      highRisk: false,
      details: diffs
    });

    if (!approved) {
      showToast('已取消修改，客戶資料保持原狀', 'warning');
      return;
    }

    Object.assign(existing, formData, { updatedAt: nowIso() });
    appendAuditLog('修改客戶資料', existing.name + '（變更 ' + diffs.length + ' 個欄位）');
    saveState();
    closeModal('customerModal');
    renderAll();
    showToast('已更新客戶資料：' + existing.name, 'success');
  }

  async function handleDeleteCustomer(customerId) {
    var existing = getCustomerById(customerId);
    if (!existing) return;

    var intCount = (existing.interactions || []).length;
    var txCount = (existing.transactions || []).length;
    var remCount = getCustomerReminders(customerId).length;

    var approved = await requestApproval({
      title: '確認永久刪除客戶：' + existing.name,
      description: '刪除客戶將會一併移除該客戶的互動紀錄、交易紀錄與相關回訪提醒，此動作無法復原。',
      riskLevel: 'high',
      highRisk: true,
      details: [
        { label: '將刪除的客戶', note: existing.name + (existing.company ? '（' + existing.company + '）' : '') },
        { label: '連動移除的相關資料', note: '互動紀錄 ' + intCount + ' 筆、交易紀錄 ' + txCount + ' 筆、回訪提醒 ' + remCount + ' 筆' }
      ]
    });

    if (!approved) {
      showToast('已取消刪除客戶', 'warning');
      return;
    }

    state.customers = state.customers.filter(function (c) { return c.id !== customerId; });
    state.reminders = state.reminders.filter(function (r) { return r.customerId !== customerId; });
    appendAuditLog('刪除客戶資料', existing.name + '（含 ' + intCount + ' 互動 / ' + txCount + ' 交易 / ' + remCount + ' 提醒）');
    saveState();
    closeDrawer();
    renderAll();
    showToast('已刪除客戶：' + existing.name, 'success');
  }

  /* -------------------------------------------------------------------------- */
  /*                               Event Wiring                                 */
  /* -------------------------------------------------------------------------- */

  function setupEventListeners() {
    // Header actions
    document.getElementById('btnAddCustomer').addEventListener('click', function () {
      openCustomerModal(null);
    });
    document.getElementById('btnEmptyAddCustomer').addEventListener('click', function () {
      openCustomerModal(null);
    });
    document.getElementById('btnLoadSampleData').addEventListener('click', handleLoadSampleData);

    document.getElementById('btnOpenSettings').addEventListener('click', function () {
      openSettingsModal('tab-modules');
    });
    document.getElementById('btnSidebarAddFeature').addEventListener('click', function () {
      openSettingsModal('tab-modules');
    });
    document.getElementById('btnManageExtensions').addEventListener('click', function () {
      openSettingsModal('tab-modules');
    });
    document.getElementById('btnQuickBackup').addEventListener('click', exportJsonBackup);

    // Search & sort
    var searchInput = document.getElementById('globalSearch');
    var clearBtn = document.getElementById('btnClearSearch');
    searchInput.addEventListener('input', function () {
      ui.searchQuery = searchInput.value;
      clearBtn.classList.toggle('hidden', !ui.searchQuery);
      if (ui.activeView !== 'customers') {
        ui.activeView = 'customers';
        renderSidebar();
        renderMainView();
      } else {
        renderCustomersView();
      }
    });
    clearBtn.addEventListener('click', function () {
      searchInput.value = '';
      ui.searchQuery = '';
      clearBtn.classList.add('hidden');
      renderCustomersView();
    });

    document.getElementById('sortSelect').addEventListener('change', function (e) {
      ui.sortBy = e.target.value;
      renderCustomersView();
    });

    // Sidebar navigation
    document.getElementById('navCustomers').addEventListener('click', function () {
      ui.activeView = 'customers';
      ui.activeCustomModuleId = null;
      renderAll();
    });

    document.getElementById('extensionNavList').addEventListener('click', function (e) {
      var navBtn = e.target.closest('[data-nav-view]');
      if (navBtn) {
        ui.activeView = navBtn.getAttribute('data-nav-view');
        ui.activeCustomModuleId = null;
        renderAll();
        return;
      }
      var customBtn = e.target.closest('[data-nav-custom-module]');
      if (customBtn) {
        ui.activeView = 'customModule';
        ui.activeCustomModuleId = customBtn.getAttribute('data-nav-custom-module');
        renderAll();
      }
    });

    // Tag filter bar
    document.getElementById('tagFilterBar').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-tag-filter]');
      if (!chip) return;
      ui.activeTagFilter = chip.getAttribute('data-tag-filter');
      renderCustomersView();
    });

    // Customer card click
    document.getElementById('customerList').addEventListener('click', function (e) {
      var card = e.target.closest('[data-customer-id]');
      if (card) openDrawer(card.getAttribute('data-customer-id'));
    });

    // Drawer header actions
    document.getElementById('btnDrawerClose').addEventListener('click', closeDrawer);
    document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);
    document.getElementById('btnDrawerEdit').addEventListener('click', function () {
      if (ui.selectedCustomerId) openCustomerModal(ui.selectedCustomerId);
    });
    document.getElementById('btnDrawerDelete').addEventListener('click', function () {
      if (ui.selectedCustomerId) handleDeleteCustomer(ui.selectedCustomerId);
    });

    // Customer modal
    document.getElementById('customerForm').addEventListener('submit', handleCustomerFormSubmit);
    document.getElementById('btnJumpToCustomFields').addEventListener('click', function () {
      closeModal('customerModal');
      openSettingsModal('tab-fields');
    });

    // Close modal buttons
    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });

    // Settings tabs
    document.querySelectorAll('.settings-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        switchSettingsTab(tab.getAttribute('data-tab'));
      });
    });

    // Approval Modal Controls
    var highRiskCheck = document.getElementById('approvalHighRiskCheck');
    var btnApprovalConfirm = document.getElementById('btnApprovalConfirm');
    highRiskCheck.addEventListener('change', function () {
      btnApprovalConfirm.disabled = !highRiskCheck.checked;
    });
    document.getElementById('btnApprovalCancel').addEventListener('click', function () {
      resolveApproval(false);
    });
    btnApprovalConfirm.addEventListener('click', function () {
      resolveApproval(true);
    });

    // Drawer delegated actions (interactions, reminders, transactions)
    setupDrawerDelegation();

    // Main content delegated actions (reminders, transactions, custom module views)
    setupMainContentDelegation();

    // Settings delegated actions
    setupSettingsDelegation();
  }

  function setupDrawerDelegation() {
    var drawerBody = document.getElementById('drawerBody');

    drawerBody.addEventListener('submit', function (e) {
      var c = getCustomerById(ui.selectedCustomerId);
      if (!c) return;

      if (e.target.id === 'drawerAddInteractionForm') {
        e.preventDefault();
        var ch = document.getElementById('newIntChannel').value;
        var note = document.getElementById('newIntNote').value.trim();
        if (!note) return;
        c.interactions.unshift({ id: createId('int'), channel: ch, note: note, createdAt: nowIso() });
        c.updatedAt = nowIso();
        saveState();
        renderAll();
        showToast('已新增互動紀錄', 'success');
      } else if (e.target.id === 'drawerAddReminderForm') {
        e.preventDefault();
        var dueDate = document.getElementById('newRemDate').value;
        var text = document.getElementById('newRemText').value.trim();
        if (!text) return;
        state.reminders.unshift({
          id: createId('rem'),
          customerId: c.id,
          dueDate: dueDate,
          text: text,
          done: false,
          createdAt: nowIso()
        });
        saveState();
        renderAll();
        showToast('已新增回訪提醒', 'success');
      } else if (e.target.id === 'drawerAddTransactionForm') {
        e.preventDefault();
        var txDate = document.getElementById('newTxDate').value;
        var txTitle = document.getElementById('newTxTitle').value.trim();
        var txAmount = Number(document.getElementById('newTxAmount').value) || 0;
        if (!txTitle) return;
        c.transactions.unshift({ id: createId('tx'), date: txDate, title: txTitle, amount: txAmount });
        c.updatedAt = nowIso();
        saveState();
        renderAll();
        showToast('已新增交易紀錄', 'success');
      }
    });

    drawerBody.addEventListener('click', async function (e) {
      var jumpBtn = e.target.closest('[data-open-settings-tab]');
      if (jumpBtn) {
        openSettingsModal(jumpBtn.getAttribute('data-open-settings-tab'));
        return;
      }

      var cancelInline = e.target.closest('[data-cancel-inline-edit]');
      if (cancelInline) {
        var kind = cancelInline.getAttribute('data-cancel-inline-edit');
        if (kind === 'interaction') ui.editingInteractionId = null;
        if (kind === 'reminder') ui.editingReminderId = null;
        if (kind === 'transaction') ui.editingTransactionId = null;
        renderAll();
        return;
      }

      var c = getCustomerById(ui.selectedCustomerId);
      if (!c) return;

      // Interactions edit / save / delete
      var editInt = e.target.closest('[data-edit-interaction]');
      if (editInt) {
        ui.editingInteractionId = editInt.getAttribute('data-edit-interaction');
        renderDrawer(c);
        return;
      }

      var saveInt = e.target.closest('[data-save-interaction]');
      if (saveInt) {
        var intId = saveInt.getAttribute('data-save-interaction');
        var item = c.interactions.find(function (x) { return x.id === intId; });
        if (!item) return;
        var newCh = document.getElementById('editIntChannel_' + intId).value;
        var newNote = document.getElementById('editIntNote_' + intId).value.trim();
        if (!newNote) { showToast('內容不可為空白', 'warning'); return; }
        if (newCh === item.channel && newNote === item.note) {
          ui.editingInteractionId = null;
          renderDrawer(c);
          return;
        }
        var okInt = await requestApproval({
          title: '確認修改互動紀錄：' + c.name,
          description: '您即將修改這筆互動紀錄，請確認變更前後內容：',
          riskLevel: 'modify',
          details: [
            { label: '聯繫管道', before: item.channel, after: newCh },
            { label: '紀錄內容', before: item.note, after: newNote }
          ]
        });
        if (!okInt) return;
        item.channel = newCh;
        item.note = newNote;
        c.updatedAt = nowIso();
        ui.editingInteractionId = null;
        appendAuditLog('修改互動紀錄', c.name + '：' + newNote);
        saveState();
        renderAll();
        showToast('已更新互動紀錄', 'success');
        return;
      }

      var delInt = e.target.closest('[data-delete-interaction]');
      if (delInt) {
        var delIntId = delInt.getAttribute('data-delete-interaction');
        var targetInt = c.interactions.find(function (x) { return x.id === delIntId; });
        if (!targetInt) return;
        var okDelInt = await requestApproval({
          title: '確認刪除互動紀錄：' + c.name,
          description: '刪除後將無法復原此筆互動紀錄。',
          riskLevel: 'high',
          highRisk: true,
          details: [{ label: '即將刪除的內容', note: '[' + targetInt.channel + '] ' + targetInt.note }]
        });
        if (!okDelInt) return;
        c.interactions = c.interactions.filter(function (x) { return x.id !== delIntId; });
        c.updatedAt = nowIso();
        appendAuditLog('刪除互動紀錄', c.name + '：' + targetInt.note);
        saveState();
        renderAll();
        showToast('已刪除互動紀錄', 'success');
        return;
      }

      // Reminders toggle / edit / save / delete
      var toggleRem = e.target.closest('[data-toggle-reminder]');
      if (toggleRem) {
        await handleToggleReminder(toggleRem.getAttribute('data-toggle-reminder'));
        return;
      }

      var editRem = e.target.closest('[data-edit-reminder]');
      if (editRem) {
        ui.editingReminderId = editRem.getAttribute('data-edit-reminder');
        renderDrawer(c);
        return;
      }

      var saveRem = e.target.closest('[data-save-reminder]');
      if (saveRem) {
        var remId = saveRem.getAttribute('data-save-reminder');
        var rem = state.reminders.find(function (r) { return r.id === remId; });
        if (!rem) return;
        var newRemDate = document.getElementById('editRemDate_' + remId).value;
        var newRemText = document.getElementById('editRemText_' + remId).value.trim();
        if (!newRemText) { showToast('提醒內容不可為空白', 'warning'); return; }
        if (newRemDate === rem.dueDate && newRemText === rem.text) {
          ui.editingReminderId = null;
          renderDrawer(c);
          return;
        }
        var okRem = await requestApproval({
          title: '確認修改回訪提醒：' + c.name,
          description: '請確認以下回訪提醒修改內容：',
          riskLevel: 'modify',
          details: [
            { label: '到期日', before: rem.dueDate, after: newRemDate },
            { label: '提醒事項', before: rem.text, after: newRemText }
          ]
        });
        if (!okRem) return;
        rem.dueDate = newRemDate;
        rem.text = newRemText;
        ui.editingReminderId = null;
        appendAuditLog('修改回訪提醒', c.name + '：' + newRemText);
        saveState();
        renderAll();
        showToast('已更新回訪提醒', 'success');
        return;
      }

      var delRem = e.target.closest('[data-delete-reminder]');
      if (delRem) {
        await handleDeleteReminder(delRem.getAttribute('data-delete-reminder'));
        return;
      }

      // Transactions edit / save / delete
      var editTx = e.target.closest('[data-edit-transaction]');
      if (editTx) {
        ui.editingTransactionId = editTx.getAttribute('data-edit-transaction');
        renderDrawer(c);
        return;
      }

      var saveTx = e.target.closest('[data-save-transaction]');
      if (saveTx) {
        var txId = saveTx.getAttribute('data-save-transaction');
        var tx = c.transactions.find(function (x) { return x.id === txId; });
        if (!tx) return;
        var newTxDate = document.getElementById('editTxDate_' + txId).value;
        var newTxTitle = document.getElementById('editTxItem_' + txId).value.trim();
        var newTxAmount = Number(document.getElementById('editTxAmount_' + txId).value) || 0;
        if (!newTxTitle) { showToast('項目名稱不可為空白', 'warning'); return; }
        if (newTxDate === tx.date && newTxTitle === tx.title && newTxAmount === Number(tx.amount)) {
          ui.editingTransactionId = null;
          renderDrawer(c);
          return;
        }
        var okTx = await requestApproval({
          title: '確認修改交易紀錄：' + c.name,
          description: '請確認以下交易金額或項目變更：',
          riskLevel: 'modify',
          details: [
            { label: '日期', before: tx.date, after: newTxDate },
            { label: '項目', before: tx.title, after: newTxTitle },
            { label: '金額', before: formatCurrency(tx.amount), after: formatCurrency(newTxAmount) }
          ]
        });
        if (!okTx) return;
        tx.date = newTxDate;
        tx.title = newTxTitle;
        tx.amount = newTxAmount;
        c.updatedAt = nowIso();
        ui.editingTransactionId = null;
        appendAuditLog('修改交易紀錄', c.name + '：' + newTxTitle + '（' + formatCurrency(newTxAmount) + '）');
        saveState();
        renderAll();
        showToast('已更新交易紀錄', 'success');
        return;
      }

      var delTx = e.target.closest('[data-delete-transaction]');
      if (delTx) {
        var delTxId = delTx.getAttribute('data-delete-transaction');
        var targetTx = c.transactions.find(function (x) { return x.id === delTxId; });
        if (!targetTx) return;
        var okDelTx = await requestApproval({
          title: '確認刪除交易紀錄：' + c.name,
          description: '刪除後將影響此客戶的累計消費總額且無法復原。',
          riskLevel: 'high',
          highRisk: true,
          details: [{ label: '即將刪除的交易', note: targetTx.date + ' · ' + targetTx.title + '（' + formatCurrency(targetTx.amount) + '）' }]
        });
        if (!okDelTx) return;
        c.transactions = c.transactions.filter(function (x) { return x.id !== delTxId; });
        c.updatedAt = nowIso();
        appendAuditLog('刪除交易紀錄', c.name + '：' + targetTx.title);
        saveState();
        renderAll();
        showToast('已刪除交易紀錄', 'success');
      }
    });
  }

  async function handleToggleReminder(remId) {
    var rem = state.reminders.find(function (r) { return r.id === remId; });
    if (!rem) return;
    var c = getCustomerById(rem.customerId);
    var custName = c ? c.name : '未知客戶';
    var nextDone = !rem.done;
    var ok = await requestApproval({
      title: '確認更新回訪提醒狀態',
      description: '是否允許變更此筆回訪提醒的完成狀態？',
      riskLevel: 'modify',
      details: [
        { label: '客戶', note: custName },
        { label: '提醒事項', note: rem.text },
        { label: '狀態變更', before: rem.done ? '已完成' : '待處理', after: nextDone ? '已完成' : '待處理' }
      ]
    });
    if (!ok) return;
    rem.done = nextDone;
    appendAuditLog('變更提醒狀態', custName + '：' + rem.text + ' → ' + (nextDone ? '已完成' : '待處理'));
    saveState();
    renderAll();
    showToast('已更新提醒狀態', 'success');
  }

  async function handleDeleteReminder(remId) {
    var rem = state.reminders.find(function (r) { return r.id === remId; });
    if (!rem) return;
    var c = getCustomerById(rem.customerId);
    var custName = c ? c.name : '未知客戶';
    var ok = await requestApproval({
      title: '確認刪除回訪提醒',
      description: '刪除後將無法復原此筆提醒事項。',
      riskLevel: 'high',
      highRisk: true,
      details: [
        { label: '客戶', note: custName },
        { label: '提醒事項', note: (rem.dueDate || '未指定日期') + ' · ' + rem.text }
      ]
    });
    if (!ok) return;
    state.reminders = state.reminders.filter(function (r) { return r.id !== remId; });
    appendAuditLog('刪除回訪提醒', custName + '：' + rem.text);
    saveState();
    renderAll();
    showToast('已刪除回訪提醒', 'success');
  }

  function setupMainContentDelegation() {
    var main = document.querySelector('.main-content');

    main.addEventListener('submit', function (e) {
      if (e.target.id === 'globalAddReminderForm') {
        e.preventDefault();
        var custId = document.getElementById('globalRemCustomer').value;
        var dueDate = document.getElementById('globalRemDate').value;
        var text = document.getElementById('globalRemText').value.trim();
        if (!custId || !text) return;
        state.reminders.unshift({
          id: createId('rem'),
          customerId: custId,
          dueDate: dueDate,
          text: text,
          done: false,
          createdAt: nowIso()
        });
        saveState();
        renderAll();
        showToast('已新增回訪提醒', 'success');
      } else if (e.target.id === 'customModuleAddItemForm') {
        e.preventDefault();
        var mod = getCustomModuleById(ui.activeCustomModuleId);
        if (!mod) return;
        var title = document.getElementById('newCustomItemTitle').value.trim();
        var note = document.getElementById('newCustomItemNote').value.trim();
        if (!title) return;
        mod.items.unshift({ id: createId('item'), title: title, note: note, done: false, createdAt: nowIso() });
        saveState();
        renderAll();
        showToast('已新增項目到「' + mod.name + '」', 'success');
      }
    });

    main.addEventListener('click', async function (e) {
      var openCust = e.target.closest('[data-open-customer]');
      if (openCust) {
        openDrawer(openCust.getAttribute('data-open-customer'));
        return;
      }

      var openTab = e.target.closest('[data-open-settings-tab]');
      if (openTab) {
        openSettingsModal(openTab.getAttribute('data-open-settings-tab'));
        return;
      }

      var gToggle = e.target.closest('[data-global-toggle-reminder]');
      if (gToggle) {
        await handleToggleReminder(gToggle.getAttribute('data-global-toggle-reminder'));
        return;
      }

      var gDelete = e.target.closest('[data-global-delete-reminder]');
      if (gDelete) {
        await handleDeleteReminder(gDelete.getAttribute('data-global-delete-reminder'));
        return;
      }

      var cancelCustom = e.target.closest('[data-cancel-inline-edit="customItem"]');
      if (cancelCustom) {
        ui.editingCustomItemId = null;
        renderMainView();
        return;
      }

      // Custom module item actions
      var mod = getCustomModuleById(ui.activeCustomModuleId);
      if (!mod) return;

      var toggleItem = e.target.closest('[data-toggle-custom-item]');
      if (toggleItem) {
        var tid = toggleItem.getAttribute('data-toggle-custom-item');
        var it = mod.items.find(function (x) { return x.id === tid; });
        if (!it) return;
        var okToggle = await requestApproval({
          title: '確認更新項目狀態：' + mod.name,
          description: '是否允許變更此項目的完成狀態？',
          riskLevel: 'modify',
          details: [
            { label: '項目', note: it.title },
            { label: '狀態', before: it.done ? '已完成' : '未完成', after: !it.done ? '已完成' : '未完成' }
          ]
        });
        if (!okToggle) return;
        it.done = !it.done;
        appendAuditLog('變更自訂功能項目狀態', mod.name + '：' + it.title);
        saveState();
        renderAll();
        return;
      }

      var editItem = e.target.closest('[data-edit-custom-item]');
      if (editItem) {
        ui.editingCustomItemId = editItem.getAttribute('data-edit-custom-item');
        renderCustomModuleView(mod);
        return;
      }

      var saveItem = e.target.closest('[data-save-custom-item]');
      if (saveItem) {
        var sid = saveItem.getAttribute('data-save-custom-item');
        var sit = mod.items.find(function (x) { return x.id === sid; });
        if (!sit) return;
        var nTitle = document.getElementById('editCustomItemTitle_' + sid).value.trim();
        var nNote = document.getElementById('editCustomItemNote_' + sid).value.trim();
        if (!nTitle) { showToast('項目名稱不可為空白', 'warning'); return; }
        if (nTitle === sit.title && nNote === (sit.note || '')) {
          ui.editingCustomItemId = null;
          renderCustomModuleView(mod);
          return;
        }
        var okSaveItem = await requestApproval({
          title: '確認修改項目：' + mod.name,
          description: '請確認以下項目修改內容：',
          riskLevel: 'modify',
          details: [
            { label: '名稱', before: sit.title, after: nTitle },
            { label: '說明 / 筆記', before: sit.note || '', after: nNote }
          ]
        });
        if (!okSaveItem) return;
        sit.title = nTitle;
        sit.note = nNote;
        ui.editingCustomItemId = null;
        appendAuditLog('修改自訂功能項目', mod.name + '：' + nTitle);
        saveState();
        renderAll();
        showToast('已更新項目', 'success');
        return;
      }

      var delItem = e.target.closest('[data-delete-custom-item]');
      if (delItem) {
        var did = delItem.getAttribute('data-delete-custom-item');
        var dit = mod.items.find(function (x) { return x.id === did; });
        if (!dit) return;
        var okDelItem = await requestApproval({
          title: '確認刪除項目：' + mod.name,
          description: '刪除後將無法復原此筆資料。',
          riskLevel: 'high',
          highRisk: true,
          details: [{ label: '即將刪除的項目', note: dit.title + (dit.note ? '（' + dit.note + '）' : '') }]
        });
        if (!okDelItem) return;
        mod.items = mod.items.filter(function (x) { return x.id !== did; });
        appendAuditLog('刪除自訂功能項目', mod.name + '：' + dit.title);
        saveState();
        renderAll();
        showToast('已刪除項目', 'success');
      }
    });
  }

  function setupSettingsDelegation() {
    var settingsModal = document.getElementById('settingsModal');

    // Show/hide dropdown options input in custom field builder
    document.getElementById('newFieldType').addEventListener('change', function (e) {
      document.getElementById('newFieldOptionsGroup').classList.toggle('hidden', e.target.value !== 'select');
    });

    // Add new custom module (additive)
    document.getElementById('customModuleForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = document.getElementById('newModuleName').value.trim();
      var type = document.getElementById('newModuleType').value;
      var icon = document.getElementById('newModuleIcon').value || '📌';
      var desc = document.getElementById('newModuleDesc').value.trim();
      if (!name) { showToast('請輸入功能名稱', 'warning'); return; }

      var newMod = {
        id: createId('mod'),
        name: name,
        icon: icon,
        type: type,
        description: desc,
        items: []
      };
      state.customModules.push(newMod);
      saveState();
      e.target.reset();
      document.getElementById('newModuleIcon').value = '📌';
      renderSettingsModal();
      renderSidebar();
      showToast('已新增自訂功能「' + name + '」至左側擴充功能區', 'success');
    });

    // Add new custom field (additive)
    document.getElementById('customFieldForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = document.getElementById('newFieldName').value.trim();
      var type = document.getElementById('newFieldType').value;
      var rawOpts = document.getElementById('newFieldOptions').value;
      if (!name) { showToast('請輸入欄位名稱', 'warning'); return; }

      var options = type === 'select'
        ? rawOpts.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean)
        : [];
      if (type === 'select' && options.length === 0) {
        showToast('請輸入至少一個下拉選單選項（用逗號分隔）', 'warning');
        return;
      }

      state.customFields.push({
        id: createId('cf'),
        name: name,
        type: type,
        options: options
      });
      saveState();
      e.target.reset();
      document.getElementById('newFieldOptionsGroup').classList.add('hidden');
      renderSettingsModal();
      if (ui.selectedCustomerId) renderAll();
      showToast('已新增自訂欄位「' + name + '」', 'success');
    });

    // Add new tag (additive)
    document.getElementById('tagForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = document.getElementById('newTagName').value.trim();
      var color = sanitizeColor(document.getElementById('newTagColor').value || PRESET_TAG_COLORS[0]);
      if (!name) { showToast('請輸入標籤名稱', 'warning'); return; }

      state.tags.push({ id: createId('tag'), name: name, color: color });
      saveState();
      e.target.reset();
      document.getElementById('newTagColor').value = PRESET_TAG_COLORS[0];
      renderSettingsModal();
      renderAll();
      showToast('已新增標籤「' + name + '」', 'success');
    });

    // Backup & Export buttons
    document.getElementById('btnExportJson').addEventListener('click', exportJsonBackup);
    document.getElementById('btnExportCsv').addEventListener('click', exportCsvCustomers);
    document.getElementById('importJsonInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) handleImportJsonFile(file);
    });

    document.getElementById('btnClearAuditLog').addEventListener('click', async function () {
      if (state.auditLog.length === 0) return;
      var ok = await requestApproval({
        title: '確認清空操作授權紀錄',
        description: '此動作將會清除所有歷史操作紀錄且無法復原。',
        riskLevel: 'high',
        highRisk: true,
        details: [{ label: '目前紀錄筆數', note: state.auditLog.length + ' 筆' }]
      });
      if (!ok) return;
      state.auditLog = [];
      appendAuditLog('清空授權紀錄', '已清空先前的歷史紀錄');
      saveState();
      renderAuditLogList();
      showToast('已清空操作授權紀錄', 'success');
    });

    // Built-in module toggle switches (guarded!)
    settingsModal.addEventListener('change', async function (e) {
      var toggle = e.target.closest('[data-toggle-builtin-module]');
      if (!toggle) return;
      var modId = toggle.getAttribute('data-toggle-builtin-module');
      var modMeta = FeatureRegistry.find(function (m) { return m.id === modId; });
      if (!modMeta) return;

      var nextEnabled = toggle.checked;
      var ok = await requestApproval({
        title: (nextEnabled ? '確認開啟功能：' : '確認停用功能：') + modMeta.name,
        description: nextEnabled
          ? '開啟後會變更介面導覽與客戶詳細資料顯示區塊。'
          : '停用後會從介面隱藏此功能區塊（既有資料仍會安全保留）。',
        riskLevel: 'modify',
        details: [
          { label: '擴充模組', note: modMeta.icon + ' ' + modMeta.name },
          { label: '狀態變更', before: nextEnabled ? '停用' : '啟用', after: nextEnabled ? '啟用' : '停用' }
        ]
      });

      if (!ok) {
        toggle.checked = !nextEnabled;
        showToast('已取消功能切換', 'warning');
        return;
      }

      state.enabledModules[modId] = nextEnabled;
      appendAuditLog('切換內建擴充功能', modMeta.name + ' → ' + (nextEnabled ? '啟用' : '停用'));
      saveState();
      renderAll();
      showToast((nextEnabled ? '已開啟' : '已停用') + '「' + modMeta.name + '」', 'success');
    });

    // Delegated clicks inside settings modal
    settingsModal.addEventListener('click', async function (e) {
      var iconBtn = e.target.closest('[data-pick-module-icon]');
      if (iconBtn) {
        document.getElementById('newModuleIcon').value = iconBtn.getAttribute('data-pick-module-icon');
        renderModuleIconPicker();
        return;
      }

      var colorBtn = e.target.closest('[data-pick-tag-color]');
      if (colorBtn) {
        document.getElementById('newTagColor').value = colorBtn.getAttribute('data-pick-tag-color');
        renderTagColorPicker();
        return;
      }

      var cancelInline = e.target.closest('[data-cancel-inline-edit]');
      if (cancelInline) {
        var k = cancelInline.getAttribute('data-cancel-inline-edit');
        if (k === 'field') ui.editingFieldId = null;
        if (k === 'tag') ui.editingTagId = null;
        if (k === 'module') ui.editingModuleId = null;
        renderSettingsModal();
        return;
      }

      // Custom Module Edit / Save / Delete
      var editMod = e.target.closest('[data-edit-custom-module]');
      if (editMod) {
        ui.editingModuleId = editMod.getAttribute('data-edit-custom-module');
        renderCustomModulesManageList();
        return;
      }

      var saveMod = e.target.closest('[data-save-custom-module]');
      if (saveMod) {
        var mid = saveMod.getAttribute('data-save-custom-module');
        var mod = getCustomModuleById(mid);
        if (!mod) return;
        var nName = document.getElementById('editModName_' + mid).value.trim();
        var nDesc = document.getElementById('editModDesc_' + mid).value.trim();
        if (!nName) { showToast('功能名稱不可為空白', 'warning'); return; }
        if (nName === mod.name && nDesc === (mod.description || '')) {
          ui.editingModuleId = null;
          renderCustomModulesManageList();
          return;
        }
        var okMod = await requestApproval({
          title: '確認修改自訂功能：' + mod.name,
          description: '此變更會更新左側擴充功能區的名稱與說明。',
          riskLevel: 'modify',
          details: [
            { label: '功能名稱', before: mod.name, after: nName },
            { label: '功能說明', before: mod.description || '', after: nDesc }
          ]
        });
        if (!okMod) return;
        mod.name = nName;
        mod.description = nDesc;
        ui.editingModuleId = null;
        appendAuditLog('修改自訂功能', nName);
        saveState();
        renderSettingsModal();
        renderAll();
        showToast('已更新自訂功能', 'success');
        return;
      }

      var delMod = e.target.closest('[data-delete-custom-module]');
      if (delMod) {
        var delMid = delMod.getAttribute('data-delete-custom-module');
        var dmod = getCustomModuleById(delMid);
        if (!dmod) return;
        var itemCnt = (dmod.items || []).length;
        var okDelMod = await requestApproval({
          title: '確認刪除自訂功能：' + dmod.name,
          description: '刪除自訂功能將會一併清除其中的所有清單或筆記資料，且無法復原。',
          riskLevel: 'high',
          highRisk: true,
          details: [
            { label: '功能名稱', note: dmod.icon + ' ' + dmod.name },
            { label: '包含項目數', note: itemCnt + ' 筆資料將一併刪除' }
          ]
        });
        if (!okDelMod) return;
        state.customModules = state.customModules.filter(function (m) { return m.id !== delMid; });
        if (ui.activeCustomModuleId === delMid) {
          ui.activeView = 'customers';
          ui.activeCustomModuleId = null;
        }
        appendAuditLog('刪除自訂功能', dmod.name + '（含 ' + itemCnt + ' 筆項目）');
        saveState();
        renderSettingsModal();
        renderAll();
        showToast('已刪除自訂功能「' + dmod.name + '」', 'success');
        return;
      }

      // Custom Field Edit / Save / Delete
      var editCf = e.target.closest('[data-edit-custom-field]');
      if (editCf) {
        ui.editingFieldId = editCf.getAttribute('data-edit-custom-field');
        renderCustomFieldsManageList();
        return;
      }

      var saveCf = e.target.closest('[data-save-custom-field]');
      if (saveCf) {
        var cfId = saveCf.getAttribute('data-save-custom-field');
        var cf = getCustomFieldById(cfId);
        if (!cf) return;
        var nCfName = document.getElementById('editFieldName_' + cfId).value.trim();
        if (!nCfName) { showToast('欄位名稱不可為空白', 'warning'); return; }
        var nCfOpts = cf.options || [];
        if (cf.type === 'select') {
          var rawEditOpts = document.getElementById('editFieldOpts_' + cfId).value;
          nCfOpts = rawEditOpts.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
        }
        var affected = countCustomersWithCustomField(cfId);
        var diffs = [];
        if (nCfName !== cf.name) diffs.push({ label: '欄位名稱', before: cf.name, after: nCfName });
        if (cf.type === 'select' && nCfOpts.join(',') !== (cf.options || []).join(',')) {
          diffs.push({ label: '下拉選項', before: (cf.options || []).join('、'), after: nCfOpts.join('、') });
        }
        if (diffs.length === 0) {
          ui.editingFieldId = null;
          renderCustomFieldsManageList();
          return;
        }
        diffs.push({ label: '影響客戶數', note: '共有 ' + affected + ' 位客戶已填寫此欄位' });

        var okCf = await requestApproval({
          title: '確認修改自訂欄位：' + cf.name,
          description: '修改自訂欄位會同步影響所有客戶的表單與顯示介面。',
          riskLevel: affected > 0 ? 'cross-data' : 'modify',
          highRisk: false,
          details: diffs
        });
        if (!okCf) return;
        cf.name = nCfName;
        if (cf.type === 'select') cf.options = nCfOpts;
        ui.editingFieldId = null;
        appendAuditLog('修改自訂欄位', nCfName + '（影響 ' + affected + ' 位客戶）');
        saveState();
        renderSettingsModal();
        renderAll();
        showToast('已更新自訂欄位', 'success');
        return;
      }

      var delCf = e.target.closest('[data-delete-custom-field]');
      if (delCf) {
        var delCfId = delCf.getAttribute('data-delete-custom-field');
        var dcf = getCustomFieldById(delCfId);
        if (!dcf) return;
        var cfAffected = countCustomersWithCustomField(delCfId);
        var okDelCf = await requestApproval({
          title: '確認刪除自訂欄位：' + dcf.name,
          description: '刪除自訂欄位將會同步清除所有客戶在此欄位中已填寫的內容，且無法復原。',
          riskLevel: 'high',
          highRisk: true,
          details: [
            { label: '欄位名稱', note: dcf.name },
            { label: '跨資料影響範圍', note: '共有 ' + cfAffected + ' 位客戶的已填寫資料會一併被清除' }
          ]
        });
        if (!okDelCf) return;
        state.customFields = state.customFields.filter(function (f) { return f.id !== delCfId; });
        state.customers.forEach(function (c) {
          if (c.customValues && Object.prototype.hasOwnProperty.call(c.customValues, delCfId)) {
            delete c.customValues[delCfId];
          }
        });
        appendAuditLog('刪除自訂欄位', dcf.name + '（清除 ' + cfAffected + ' 位客戶資料）');
        saveState();
        renderSettingsModal();
        renderAll();
        showToast('已刪除自訂欄位「' + dcf.name + '」', 'success');
        return;
      }

      // Tag Edit / Save / Delete
      var editTag = e.target.closest('[data-edit-tag]');
      if (editTag) {
        ui.editingTagId = editTag.getAttribute('data-edit-tag');
        renderTagsManageList();
        return;
      }

      var saveTag = e.target.closest('[data-save-tag]');
      if (saveTag) {
        var tid = saveTag.getAttribute('data-save-tag');
        var tag = getTagById(tid);
        if (!tag) return;
        var nTagName = document.getElementById('editTagName_' + tid).value.trim();
        var nTagColor = sanitizeColor(document.getElementById('editTagColor_' + tid).value);
        if (!nTagName) { showToast('標籤名稱不可為空白', 'warning'); return; }
        if (nTagName === tag.name && nTagColor === tag.color) {
          ui.editingTagId = null;
          renderTagsManageList();
          return;
        }
        var tagAffected = countCustomersUsingTag(tid);
        var okTag = await requestApproval({
          title: '確認修改標籤：' + tag.name,
          description: '修改標籤名稱或顏色會同步更新所有套用此標籤的客戶。',
          riskLevel: tagAffected > 0 ? 'cross-data' : 'modify',
          details: [
            { label: '標籤名稱', before: tag.name, after: nTagName },
            { label: '標籤顏色', before: tag.color, after: nTagColor },
            { label: '跨資料影響範圍', note: '共有 ' + tagAffected + ' 位客戶目前使用此標籤' }
          ]
        });
        if (!okTag) return;
        tag.name = nTagName;
        tag.color = nTagColor;
        ui.editingTagId = null;
        appendAuditLog('修改標籤', nTagName + '（影響 ' + tagAffected + ' 位客戶）');
        saveState();
        renderSettingsModal();
        renderAll();
        showToast('已更新標籤', 'success');
        return;
      }

      var delTag = e.target.closest('[data-delete-tag]');
      if (delTag) {
        var delTid = delTag.getAttribute('data-delete-tag');
        var dtag = getTagById(delTid);
        if (!dtag) return;
        var delTagAffected = countCustomersUsingTag(delTid);
        var okDelTag = await requestApproval({
          title: '確認刪除標籤：' + dtag.name,
          description: '刪除此標籤會同步從所有相關客戶身上移除該標籤標記。',
          riskLevel: 'high',
          highRisk: true,
          details: [
            { label: '標籤名稱', note: dtag.name },
            { label: '跨資料影響範圍', note: '將從 ' + delTagAffected + ' 位客戶身上移除此標籤' }
          ]
        });
        if (!okDelTag) return;
        state.tags = state.tags.filter(function (t) { return t.id !== delTid; });
        state.customers.forEach(function (c) {
          if (Array.isArray(c.tagIds)) {
            c.tagIds = c.tagIds.filter(function (id) { return id !== delTid; });
          }
        });
        if (ui.activeTagFilter === delTid) ui.activeTagFilter = 'ALL';
        appendAuditLog('刪除標籤', dtag.name + '（從 ' + delTagAffected + ' 位客戶移除）');
        saveState();
        renderSettingsModal();
        renderAll();
        showToast('已刪除標籤「' + dtag.name + '」', 'success');
      }
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                               Bootstrap                                    */
  /* -------------------------------------------------------------------------- */

  document.addEventListener('DOMContentLoaded', function () {
    setupEventListeners();
    initStorageAndLoad().then(function () {
      renderAll();
    });
  });
})();

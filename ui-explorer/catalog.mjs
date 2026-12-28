export const tokenFile = 'client/src/index.css';

/**
 * Screens rendered by the real app with recorded fictional answers.
 * `viewer`: whose answers to use (see record.mjs). `states`: adds an empty or a loading version, by
 * holding back the answers whose path matches `data`. `steps`: buttons pressed after the page opens.
 */
const screens = [
  ['landing', 'Home', 'Public', 'landing.tsx', { path: '/', viewer: 'guest', data: '^/api/landing/content$', states: ['empty'] }],
  ['sign-in', 'Sign in', 'Public', 'landing.tsx', { path: '/login', viewer: 'guest', file: 'client/src/components/auth-dialog.tsx' }],
  ['privacy', 'Privacy policy', 'Public', 'privacy.tsx', { path: '/privacy', viewer: 'guest' }],
  ['terms', 'Terms of service', 'Public', 'terms.tsx', { path: '/terms', viewer: 'guest' }],
  ['onboarding', 'First setup', 'Public', 'onboarding.tsx', { path: '/onboarding', viewer: 'newcomer' }],

  ['posts', 'Posts', 'Personal', 'posts.tsx', { path: '/dashboard', viewer: 'creator', data: '^/rest/v1/posts$', states: ['empty', 'loading'] }],
  ['new-post', 'New post', 'Personal', 'posts.tsx', { path: '/dashboard', viewer: 'creator', steps: ['[data-testid="nav-new-post"], [data-testid="button-create-post"]'], file: 'client/src/components/post-creator-dialog.tsx' }],
  ['post-viewer', 'Post viewer', 'Personal', 'posts.tsx', { path: '/dashboard', viewer: 'creator', steps: ['[data-testid^="card-post-"] button'], file: 'client/src/components/post-viewer-dialog.tsx' }],
  ['trash', 'Trash', 'Personal', 'trash.tsx', { path: '/trash', viewer: 'creator', data: '^/api/trash', states: ['empty', 'loading'] }],
  ['autopilot', 'Autopilot', 'Personal', 'autopilot.tsx', { path: '/autopilot', viewer: 'creator' }],
  ['settings', 'Settings', 'Personal', 'settings.tsx', { path: '/settings', viewer: 'creator' }],
  ['settings-social', 'Settings — integrations', 'Personal', 'settings.tsx', { path: '/settings?tab=social', viewer: 'creator' }],
  ['billing', 'Billing', 'Personal', 'credits.tsx', { path: '/billing', viewer: 'creator' }],
  ['affiliate', 'Affiliate', 'Personal', 'affiliate-dashboard.tsx', { path: '/affiliate', viewer: 'affiliate' }],

  ['company-posts', 'Company posts', 'Company', 'workspace-posts.tsx', { path: '/dashboard', viewer: 'company', data: '^/api/workspaces/[^/]+/posts', states: ['empty', 'loading'] }],
  ['company-new-draft', 'Company new draft', 'Company', 'workspace-posts.tsx', { path: '/dashboard', viewer: 'company', steps: ['[data-testid="nav-new-draft"], [data-testid="workspace-new-draft"], [data-testid="workspace-new-post"]'] }],
  ['company-autopilot', 'Company autopilot', 'Company', 'workspace-autopilot.tsx', { path: '/autopilot', viewer: 'company' }],
  ['company-settings', 'Company settings', 'Company', 'workspace-settings.tsx', { path: '/settings', viewer: 'company' }],
  ['company-trash', 'Company trash', 'Company', 'workspace-posts.tsx', { path: '/trash', viewer: 'company' }],

  ...['dashboard', 'users', 'generations', 'quality', 'pricing', 'post-creation', 'landing', 'seo', 'settings', 'integrations'].map((tab) =>
    ['admin-' + tab, 'Admin — ' + tab.replace('-', ' '), 'Admin', 'admin.tsx', { path: '/admin/' + tab, viewer: 'admin' }]),
  ['admin-workspaces', 'Admin — companies', 'Admin', 'workspaces.tsx', { path: '/admin/workspaces', viewer: 'admin' }],
];

export const scenarios = screens.flatMap(([id, name, group, page, { states, file, ...scene }]) =>
  [[id, name, 'populated'], ...(states ?? []).map((state) => [`${id}-${state}`, `${name} — ${state}`, state])]
    .map(([scenario, label, state]) => ({
      id: scenario, scenario, name: label, group, kind: 'screen', fixture: true,
      page: 'client/src/pages/' + page,
      file: file ?? 'client/src/pages/' + page,
      scene: { ...scene, state },
    })));

export const componentFixtures = new Map(Object.entries({
  'ui/alert.tsx': ['Alert'],
  'ui/badge.tsx': ['Badge'],
  'ui/button.tsx': ['Button'],
  'ui/calendar.tsx': ['Calendar'],
  'ui/card.tsx': ['Card'],
  'ui/check-field.tsx': ['CheckField'],
  'ui/checkbox.tsx': ['Checkbox'],
  'ui/choice.tsx': ['Choice', 'SegmentedControl'],
  'ui/collapsible-list.tsx': ['CollapsibleList'],
  'ui/color-picker.tsx': ['ColorPicker'],
  'ui/confirm-dialog.tsx': ['ConfirmDialog'],
  'ui/ContentLanguageSelect.tsx': ['ContentLanguageSelect'],
  'ui/copy-button.tsx': ['CopyButton'],
  'ui/copy-field.tsx': ['CopyField'],
  'ui/country-flag.tsx': ['CountryFlag'],
  'ui/detail-list.tsx': ['DetailList'],
  'ui/dialog.tsx': ['Dialog'],
  'ui/dropdown-menu.tsx': ['DropdownMenu'],
  'ui/empty-state.tsx': ['EmptyState'],
  'ui/entity-avatar.tsx': ['EntityAvatar'],
  'ui/form-field.tsx': ['FormField', 'SettingRow'],
  'ui/generating-loader.tsx': ['GeneratingLoader'],
  'ui/icon-action.tsx': ['IconAction'],
  'ui/icon-tile.tsx': ['IconTile'],
  'ui/input-otp.tsx': ['InputOTP'],
  'ui/input.tsx': ['Input'],
  'ui/key-field.tsx': ['KeyField'],
  'ui/LanguageToggle.tsx': ['LanguageToggle'],
  'ui/list-input.tsx': ['ListInput'],
  'ui/media-dropzone.tsx': ['MediaDropzone'],
  'ui/media-thumb.tsx': ['MediaThumb'],
  'ui/meter.tsx': ['Meter'],
  'ui/money-input.tsx': ['MoneyInput'],
  'ui/option-select.tsx': ['OptionSelect'],
  'ui/page.tsx': ['PageHeader', 'Section'],
  'ui/pager.tsx': ['Pager'],
  'ui/panel.tsx': ['Panel'],
  'ui/phone-input.tsx': ['PhoneInput'],
  'ui/post-tile.tsx': ['PostTile'],
  'ui/save-bar.tsx': ['SaveBar'],
  'ui/save-button.tsx': ['SaveButton'],
  'ui/search-field.tsx': ['SearchField'],
  'ui/settings-panel.tsx': ['SettingsPanel'],
  'ui/skeleton.tsx': ['Skeleton'],
  'ui/spinner.tsx': ['LoadingState', 'Spinner'],
  'ui/stat-card.tsx': ['StatCard'],
  'ui/switch.tsx': ['Switch'],
  'ui/table.tsx': ['Table'],
  'ui/textarea.tsx': ['Textarea'],
  'ui/tooltip.tsx': ['Tooltip'],
  'account-picker.tsx': ['AccountPicker'],
  'aspect-ratio-picker.tsx': ['AspectRatioPicker'],
  'brand-colors-editor.tsx': ['BrandColorsEditor'],
  'expiration-timer.tsx': ['ExpirationBadge'],
  'google-button.tsx': ['GoogleButton'],
  'logo.tsx': ['Logo'],
  'page-loader.tsx': ['PageLoader'],
  'post-kind-badge.tsx': ['PostKindBadge'],
  'publication-badge.tsx': ['PublicationBadge'],
  'social-account.tsx': ['ConnectAccountButtons', 'SocialAccountList'],
  'social-platform-icon.tsx': ['SocialPlatformIcon'],
  'x-mark.tsx': ['XMark'],
}).map(([file, names]) => ['client/src/components/' + file, new Set(names)]));

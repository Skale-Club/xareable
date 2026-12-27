import { useState, type ComponentType, type ReactNode } from 'react';
import { Bell, Copy, Heart, Image, Layers, Pencil, Plus, Sparkles, Trash2, Type, Users, Zap } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckField } from '@/components/ui/check-field';
import { Checkbox } from '@/components/ui/checkbox';
import { Choice, SegmentedControl } from '@/components/ui/choice';
import { CollapsibleItem, CollapsibleList } from '@/components/ui/collapsible-list';
import { ColorPicker } from '@/components/ui/color-picker';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ContentLanguageSelect } from '@/components/ui/ContentLanguageSelect';
import { CopyButton } from '@/components/ui/copy-button';
import { CopyField } from '@/components/ui/copy-field';
import { CountryFlag } from '@/components/ui/country-flag';
import { DetailList } from '@/components/ui/detail-list';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { EntityAvatar } from '@/components/ui/entity-avatar';
import { FormField, SettingRow } from '@/components/ui/form-field';
import { GeneratingLoader } from '@/components/ui/generating-loader';
import { IconAction } from '@/components/ui/icon-action';
import { IconTile } from '@/components/ui/icon-tile';
import { Input } from '@/components/ui/input';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { KeyField } from '@/components/ui/key-field';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { ListInput } from '@/components/ui/list-input';
import { MediaDropzone } from '@/components/ui/media-dropzone';
import { MediaThumb } from '@/components/ui/media-thumb';
import { Meter } from '@/components/ui/meter';
import { MoneyInput } from '@/components/ui/money-input';
import { OptionSelect } from '@/components/ui/option-select';
import { PageHeader, Section } from '@/components/ui/page';
import { Pager } from '@/components/ui/pager';
import { Panel } from '@/components/ui/panel';
import { PhoneInput } from '@/components/ui/phone-input';
import { PostTile } from '@/components/ui/post-tile';
import { SaveBar } from '@/components/ui/save-bar';
import { SaveButton } from '@/components/ui/save-button';
import { SearchField } from '@/components/ui/search-field';
import { SettingsActions, SettingsPanel, SettingsSection } from '@/components/ui/settings-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingState, Spinner } from '@/components/ui/spinner';
import { StatCard, statGridClass } from '@/components/ui/stat-card';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AccountPicker } from '@/components/account-picker';
import { AspectRatioPicker } from '@/components/aspect-ratio-picker';
import { BrandColorsEditor } from '@/components/brand-colors-editor';
import { ExpirationBadge } from '@/components/expiration-timer';
import { GoogleButton, OrDivider } from '@/components/google-button';
import { Logo } from '@/components/logo';
import { PageLoader } from '@/components/page-loader';
import { PostKindBadge } from '@/components/post-kind-badge';
import { PublicationBadge } from '@/components/publication-badge';
import { ConnectAccountButtons, SocialAccountList } from '@/components/social-account';
import { SocialPlatformIcon } from '@/components/social-platform-icon';
import { XMark } from '@/components/x-mark';
import { formatPhone } from '@/lib/phone';
import type { SupportedLanguage } from '@shared/schema';

/** Pieces side by side, wrapping on small screens. */
function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

/** A control that keeps its own value while it is on the bench. */
function Held<T>({ start, children }: { start: T; children: (value: T, change: (value: T) => void) => ReactNode }) {
  const [value, setValue] = useState(start);
  return <>{children(value, setValue)}</>;
}

const picture = (from: string, to: string) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><rect width="400" height="500" fill="${from}"/><circle cx="270" cy="190" r="110" fill="${to}"/></svg>`);
const pictures = [picture('#3b2a63', '#c9a7f5'), picture('#173d3a', '#8fd3b6'), picture('#4b2430', '#f2a7a0')];
const accounts = [
  { id: 'a', platform: 'instagram', name: 'Harbor Fitness', username: 'harborfitness' },
  { id: 'b', platform: 'tiktok', name: 'Harbor Fitness', username: 'harbor.moves' },
  { id: 'c', platform: 'facebook', name: 'Harbor Fitness Boston', username: null },
];
const options = [{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'never', label: 'Never', disabled: true }] as const;
const ratios = [{ value: '1:1', label: 'Square' }, { value: '4:5', label: 'Feed' }, { value: '9:16', label: 'Story' }, { value: '16:9', label: 'Wide' }] as const;
const nothing = () => {};

/** One entry per component name listed in catalog.mjs. */
export const fixtures: Record<string, ComponentType> = {
  Alert: () => <div className="space-y-4">{(['default', 'success', 'warning', 'destructive'] as const).map((variant) => (
    <Alert key={variant} variant={variant}><Bell /><AlertTitle>{variant}</AlertTitle><AlertDescription>Your next post goes out at 9:00.</AlertDescription></Alert>))}</div>,
  Badge: () => <Row>{(['default', 'secondary', 'success', 'warning', 'destructive', 'outline', 'overlay'] as const).map((variant) => <Badge key={variant} variant={variant}>{variant}</Badge>)}</Row>,
  Button: () => <Held start={0}>{(clicks, change) => <>
    <Row>{(['brand', 'default', 'secondary', 'outline', 'ghost', 'destructive'] as const).map((variant) =>
      <Button key={variant} variant={variant} onClick={() => change(clicks + 1)}><Plus />{variant}</Button>)}</Row>
    <Row><Button size="sm">Small</Button><Button>Default</Button><Button size="lg">Large</Button><Button size="icon" aria-label="Add"><Plus /></Button><Button disabled>Disabled</Button></Row>
    <output className="block text-sm text-muted-foreground">Clicks: {clicks}</output></>}</Held>,
  Calendar: () => <Held<Date | undefined> start={new Date()}>{(day, change) => <Calendar mode="single" selected={day} onSelect={change} />}</Held>,
  Card: () => <Card><CardHeader><CardTitle>Weekly plan</CardTitle><CardDescription>Three posts are ready.</CardDescription></CardHeader><CardContent><Button variant="outline">Open plan</Button></CardContent></Card>,
  CheckField: () => <Held start={true}>{(checked, onChange) => <div className="space-y-2">
    <CheckField label="Add my logo" checked={checked} onChange={onChange} /><CheckField label="Not available" checked={false} onChange={nothing} disabled /></div>}</Held>,
  Checkbox: () => <Row><Checkbox defaultChecked aria-label="On" /><Checkbox aria-label="Off" /><Checkbox disabled aria-label="Disabled" /></Row>,
  Choice: () => <Held start="image">{(value, change) => <>
    <div className="grid grid-cols-2 gap-3">{[['image', 'One picture', Image], ['carousel', 'Carousel', Layers]].map(([id, label, Icon]) =>
      <Choice key={id as string} selected={value === id} onClick={() => change(id as string)} className="p-4 text-left"><IconTile icon={Icon as typeof Image} active={value === id} /><span className="mt-3 block">{label as string}</span></Choice>)}</div>
    <Row>{['image', 'carousel'].map((id) => <Choice key={id} shape="pill" selected={value === id} onClick={() => change(id)}>{id}</Choice>)}</Row></>}</Held>,
  SegmentedControl: () => <Held<string | null> start="month">{(value, change) => <SegmentedControl label="Period" value={value} onChange={change} options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} />}</Held>,
  CollapsibleList: () => <CollapsibleList>{['Editorial', 'Minimal', 'Bold'].map((name) =>
    <CollapsibleItem key={name} value={name} title={name} detail="Used in 12 posts" icon={<IconTile icon={Type} />} actions={<IconAction icon={Trash2} label="Remove" />}>
      <FormField label="Name" htmlFor={name}><Input id={name} defaultValue={name} /></FormField></CollapsibleItem>)}</CollapsibleList>,
  ColorPicker: () => <Held start="#8b5cf6">{(value, change) => <ColorPicker label="Main color" value={value} onChange={change} />}</Held>,
  ConfirmDialog: () => <Held start={true}>{(open, change) => <><Button variant="destructive" onClick={() => change(true)}>Delete post</Button>
    <ConfirmDialog open={open} onClose={() => change(false)} onConfirm={() => change(false)} title="Delete this post?" description="It stays in the trash for 30 days." confirmLabel="Delete" destructive /></>}</Held>,
  ContentLanguageSelect: () => <Held<SupportedLanguage> start="en">{(value, change) => <ContentLanguageSelect value={value} onChange={change} />}</Held>,
  CopyButton: () => <CopyButton value="xareable" label="Copy link" />,
  CopyField: () => <CopyField label="Invitation link" value="https://xareable.com/?ref=harbor" />,
  CountryFlag: () => <Row>{['us', 'br', 'pt', 'es', 'mx', 'gb'].map((code) => <CountryFlag key={code} code={code} className="h-5 w-5" />)}</Row>,
  DetailList: () => <DetailList items={[{ label: 'Plan', value: 'Pay as you go' }, { label: 'Balance', value: '$ 18.40' }, { label: 'Next charge', value: 'Jan 4' }]} />,
  Dialog: () => <Dialog defaultOpen><DialogTrigger asChild><Button>Open window</Button></DialogTrigger><DialogContent>
    <DialogHeader><DialogTitle>New track</DialogTitle><DialogDescription>Posts go out on the days you choose.</DialogDescription></DialogHeader>
    <div className="space-y-field"><FormField label="Name" htmlFor="track"><Input id="track" defaultValue="Morning tips" /></FormField><FormField label="Subject" htmlFor="subject" hint="One line is enough."><Textarea id="subject" /></FormField></div>
    <DialogFooter><Button>Create track</Button></DialogFooter></DialogContent></Dialog>,
  DropdownMenu: () => <DropdownMenu defaultOpen modal={false}><DropdownMenuTrigger asChild><Button variant="outline">Actions</Button></DropdownMenuTrigger><DropdownMenuContent align="start">
    <DropdownMenuLabel>Post</DropdownMenuLabel><DropdownMenuItem><Pencil />Edit</DropdownMenuItem><DropdownMenuItem><Copy />Duplicate</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem><Trash2 />Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu>,
  EmptyState: () => <><EmptyState icon={Image} title="No posts yet" description="Your first one takes about a minute." action={<Button variant="brand"><Plus />New post</Button>} /><EmptyState compact icon={Users} title="No people yet" /></>,
  EntityAvatar: () => <Row><EntityAvatar name="Harbor Fitness" size="sm" /><EntityAvatar name="Harbor Fitness" /><EntityAvatar name="Padaria Sol" src={pictures[1]} size="lg" /><EntityAvatar name="Ana" round /></Row>,
  FormField: () => <div className="space-y-field"><FormField label="Company name" htmlFor="name" hint="Shown on your posts."><Input id="name" defaultValue="Harbor Fitness" /></FormField>
    <FormField label="Website" htmlFor="site" optional><Input id="site" /></FormField><FormField label="Email" htmlFor="mail" error="Enter a complete email."><Input id="mail" defaultValue="ana@" aria-invalid /></FormField></div>,
  SettingRow: () => <Held start={true}>{(on, change) => <SettingRow label="Publish without review" htmlFor="review" hint="Posts go out as soon as they are ready."><Switch id="review" checked={on} onCheckedChange={change} /></SettingRow>}</Held>,
  GeneratingLoader: () => <GeneratingLoader title="Creating your post" message="Drawing the picture" progress={62} />,
  IconAction: () => <Row><IconAction icon={Pencil} label="Edit" /><IconAction icon={Copy} label="Copy" variant="outline" /><IconAction icon={Trash2} label="Delete" disabled /></Row>,
  IconTile: () => <Row><IconTile icon={Zap} size="sm" /><IconTile icon={Zap} /><IconTile icon={Zap} size="lg" /><IconTile icon={Sparkles} active /></Row>,
  InputOTP: () => <Held start="482">{(value, change) => <InputOTP maxLength={6} value={value} onChange={change}><InputOTPGroup>{[0, 1, 2, 3, 4, 5].map((slot) => <InputOTPSlot key={slot} index={slot} />)}</InputOTPGroup></InputOTP>}</Held>,
  Input: () => <div className="space-y-4"><Input placeholder="Company name" aria-label="Company name" /><Input defaultValue="Harbor Fitness" aria-label="Filled" /><Input disabled defaultValue="Locked" aria-label="Locked" /></div>,
  KeyField: () => <Held start="">{(value, change) => <KeyField id="key" label="Zernio key" value={value} onChange={change} current="zrn_…4f2a" hint="Paste a new key to replace it." onClear={nothing} />}</Held>,
  LanguageToggle: () => <LanguageToggle showLabel />,
  ListInput: () => <Held start={['Fitness', 'Healthy food', 'Sleep']}>{(value, change) => <ListInput aria-label="Subjects" value={value} onChange={change} />}</Held>,
  MediaDropzone: () => <div className="space-y-field"><MediaDropzone label="Add pictures" hint="PNG, JPG or WebP" accept="image/*" onFiles={nothing} /><MediaDropzone label="Logo" accept="image/*" previewUrl={pictures[0]} onFiles={nothing} onRemove={nothing} /></div>,
  MediaThumb: () => <Row><MediaThumb images={[pictures[0]]} className="h-20 w-16" /><MediaThumb images={pictures} className="h-20 w-16" /><MediaThumb images={[null]} className="h-20 w-16" /></Row>,
  Meter: () => <Meter label="Posts this month" value="18 of 30" percent={60} hint="Starts again on Jan 1" />,
  MoneyInput: () => <MoneyInput defaultValue="25" aria-label="Amount" />,
  OptionSelect: () => <Held<(typeof options)[number]['value']> start="daily">{(value, change) => <OptionSelect label="How often" value={value} onChange={change} options={options} />}</Held>,
  PageHeader: () => <PageHeader eyebrow="Harbor Fitness" title="Posts" description="Everything you created." actions={<Button variant="brand"><Plus />New post</Button>} />,
  Section: () => <Section title="This week" description="Scheduled posts" actions={<Button size="sm" variant="outline">See all</Button>}><div className="grid grid-cols-3 gap-4">{pictures.map((src) => <PostTile key={src} imageUrl={src} meta="Today" />)}</div></Section>,
  Pager: () => <Held start={2}>{(page, change) => <Pager page={page} totalPages={6} onPage={change} total="68 posts" />}</Held>,
  Panel: () => <Panel title="People" description="Who works in this company" actions={<Button size="sm">Invite</Button>}><DetailList items={[{ label: 'Ana Costa', value: 'Owner' }, { label: 'Leo Park', value: 'Creator' }]} /></Panel>,
  PhoneInput: () => <Held start={formatPhone('US', '6175550142')}>{(value, change) => <FormField label="Phone" htmlFor="phone"><PhoneInput id="phone" value={value} onChange={change} /></FormField>}</Held>,
  PostTile: () => <div className="grid grid-cols-2 gap-5 sm:grid-cols-3"><PostTile imageUrl={pictures[0]} meta="Dec 18" caption="Move every day" openLabel="Open" onOpen={nothing} status={<PublicationBadge status="published" />} />
    <PostTile imageUrl={pictures[1]} meta="Dec 17" stacked kind={<PostKindBadge type="carousel" slideCount={5} />} actions={<IconAction icon={Trash2} label="Delete" />} openLabel="Open" onOpen={nothing} /><PostTile imageUrl={pictures[2]} meta="Dec 15" selected openLabel="Open" onOpen={nothing} /></div>,
  SaveBar: () => <Held start="Harbor Fitness">{(value, change) => <><FormField label="Company name" htmlFor="saved" hint="Change it to see the bar react."><Input id="saved" value={value} onChange={(event) => change(event.target.value)} /></FormField>
    <SaveBar dirty={value !== 'Harbor'} onSave={() => change('Harbor')} onDiscard={() => change('Harbor')} /></>}</Held>,
  SaveButton: () => <Row><SaveButton type="button">Save</SaveButton><SaveButton type="button" pending>Save</SaveButton></Row>,
  SearchField: () => <SearchField placeholder="Search people" />,
  SettingsPanel: () => <SettingsPanel><SettingsSection title="Company" description="Used in every post."><FormField label="Name" htmlFor="company"><Input id="company" defaultValue="Harbor Fitness" /></FormField><FormField label="Niche" htmlFor="niche"><Input id="niche" defaultValue="Gym" /></FormField></SettingsSection>
    <SettingsSection title="Publishing" badge={<Badge variant="success">On</Badge>}><SettingRow label="Publish without review" htmlFor="auto"><Switch id="auto" defaultChecked /></SettingRow><SettingsActions note="Saved today"><SaveButton type="button">Save</SaveButton></SettingsActions></SettingsSection></SettingsPanel>,
  Skeleton: () => <div className="space-y-3"><Skeleton className="h-40 w-full rounded-2xl" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/3" /></div>,
  LoadingState: () => <LoadingState label="Loading posts" />,
  Spinner: () => <Spinner className="h-6 w-6" />,
  StatCard: () => <Held start={0}>{(active, change) => <div className={statGridClass}>{[['Posts', '128', Image], ['People', '14', Users], ['Likes', '2.4k', Heart]].map(([label, value, icon], index) =>
    <StatCard key={label as string} label={label as string} value={value as string} icon={icon as typeof Image} sub="This month" active={active === index} onClick={() => change(index)} />)}<StatCard label="Spend" value="" loading /></div>}</Held>,
  Switch: () => <Row><Switch defaultChecked aria-label="On" /><Switch aria-label="Off" /><Switch disabled aria-label="Disabled" /></Row>,
  Table: () => <Table><TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Role</TableHead><TableHead className="text-right">Posts</TableHead></TableRow></TableHeader>
    <TableBody>{[['Ana Costa', 'Owner', 42], ['Leo Park', 'Creator', 17], ['Mia Chen', 'Viewer', 0]].map((row) => <TableRow key={row[0]}><TableCell>{row[0]}</TableCell><TableCell>{row[1]}</TableCell><TableCell className="text-right">{row[2]}</TableCell></TableRow>)}</TableBody></Table>,
  Textarea: () => <Textarea aria-label="Caption" defaultValue="Small steps, every day." />,
  Tooltip: () => <Tooltip defaultOpen><TooltipTrigger asChild><Button variant="outline">Publish</Button></TooltipTrigger><TooltipContent>Goes out at 9:00</TooltipContent></Tooltip>,
  AccountPicker: () => <Held start={['a']}>{(selected, change) => <AccountPicker accounts={accounts} selected={selected} isDisabled={(account) => account.id === 'c'}
    onToggle={(id, on) => change(on ? [...selected, id] : selected.filter((other) => other !== id))} />}</Held>,
  AspectRatioPicker: () => <Held<(typeof ratios)[number]['value']> start="4:5">{(value, change) => <AspectRatioPicker label="Format" value={value} onChange={change} options={ratios} />}</Held>,
  BrandColorsEditor: () => <Held<string[]> start={['#8b5cf6', '#f2a7a0', '#173d3a']}>{(colors, change) => <BrandColorsEditor colors={colors} onChange={change} />}</Held>,
  ExpirationBadge: () => <Row>{[1, 5, 25].map((days) => <ExpirationBadge key={days} expiresAt={new Date(Date.now() + days * 86_400_000).toISOString()} />)}</Row>,
  GoogleButton: () => <div className="mx-auto max-w-sm space-y-4"><GoogleButton pending={false} /><OrDivider /><GoogleButton pending /></div>,
  Logo: () => <Logo />,
  PageLoader: () => <PageLoader fullscreen={false} testId="page-loader-sample" />,
  PostKindBadge: () => <Row><PostKindBadge type="carousel" slideCount={5} /><PostKindBadge type="video" /><PostKindBadge type="enhancement" /></Row>,
  PublicationBadge: () => <Row>{([null, 'sending', 'submitted', 'published', 'partial', 'failed', 'unknown'] as const).map((status) => <PublicationBadge key={String(status)} status={status} />)}</Row>,
  ConnectAccountButtons: () => <ConnectAccountButtons onConnect={nothing} />,
  SocialAccountList: () => <SocialAccountList accounts={accounts} trailing={() => <Badge variant="success">Connected</Badge>} />,
  SocialPlatformIcon: () => <Row>{['instagram', 'tiktok', 'facebook', 'linkedin', 'youtube'].map((platform) => <SocialPlatformIcon key={platform} platform={platform} className="h-6 w-6" />)}</Row>,
  XMark: () => <Row><XMark className="h-32" /><XMark plain className="h-16" /></Row>,
};

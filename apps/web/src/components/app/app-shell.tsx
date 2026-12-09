"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Bookmark,
  ChevronDown,
  ChevronRight,
  FileText,
  Flame,
  Home,
  MessageCircle,
  Moon,
  PenLine,
  Plus,
  Search,
  SlidersHorizontal,
  UserRound,
  VenetianMask,
} from "lucide-react";
import { trendingTopics } from "@/data/mock-data";
import { useSpill } from "@/providers/spill-provider";
import { SpillBrand } from "@/components/brand/SpillBrand";
import { ComposerModal } from "./composer-modal";
import styles from "./app-shell.module.css";

type NavItem = {
  label: string;
  href: string;
  icon: typeof Home;
};

const navItems: NavItem[] = [
  { label: "Home", href: "/feed", icon: Home },
  { label: "Explore", href: "/explore", icon: Search },
  { label: "Activity", href: "/activity", icon: Bell },
  { label: "Saved", href: "/saved", icon: Bookmark },
  { label: "Profile", href: "/profile", icon: UserRound },
];

const mobileNavItems = [navItems[0], navItems[1], navItems[2], navItems[4]];

function isCurrentPath(pathname: string, href: string) {
  return pathname === href || (href !== "/feed" && pathname.startsWith(`${href}/`));
}

function NavLink({ item, unreadActivityCount, compact = false }: { item: NavItem; unreadActivityCount: number; compact?: boolean }) {
  const pathname = usePathname();
  const active = isCurrentPath(pathname ?? "", item.href);
  const Icon = item.icon;

  return (
    <Link
      className={`${compact ? styles.bottomNavLink : styles.navLink} ${active ? styles.active : ""}`}
      href={item.href}
      aria-current={active ? "page" : undefined}
    >
      <Icon aria-hidden="true" strokeWidth={active ? 2.45 : 2} />
      <span>{item.label}</span>
      {item.label === "Activity" && unreadActivityCount > 0 ? <i className={styles.notificationDot}>{unreadActivityCount}</i> : null}
    </Link>
  );
}

function LeftRail() {
  const { viewer, openComposer, unreadActivityCount } = useSpill();

  return (
    <aside className={styles.leftRail} aria-label="Primary navigation">
      <SpillBrand className={styles.shellBrand} href="/feed" variant="compact" />
      <nav className={styles.navList}>
        {navItems.map((item) => (
          <NavLink item={item} unreadActivityCount={unreadActivityCount} key={item.href} />
        ))}
        {viewer ? <NavLink item={{ label: "Campus issues", href: "/issues", icon: FileText }} unreadActivityCount={unreadActivityCount} /> : null}
      </nav>
      <button className={styles.spillButton} type="button" onClick={openComposer}>
        <PenLine aria-hidden="true" />
        <span>Spill something</span>
      </button>
      <div className={styles.leftMessage} aria-hidden="true">
        <p>same people.<br />new perspectives.</p>
        <span />
        <small>A KINDER CAMPUS<br />STARTS HERE.</small>
      </div>
    </aside>
  );
}

function TopicIcon({ icon }: { icon: (typeof trendingTopics)[number]["icon"] }) {
  if (icon === "flame") {
    return <Flame aria-hidden="true" />;
  }

  if (icon === "message") {
    return <MessageCircle aria-hidden="true" />;
  }

  return <Moon aria-hidden="true" />;
}

function RightRail() {
  const { viewer, profile, preferences } = useSpill();
  return (
    <aside className={styles.rightRail} aria-label="Community highlights">
      <Link className={styles.profileSummary} href="/profile">
        <span className={styles.profileAvatar}><VenetianMask aria-hidden="true" /></span>
        <span><small>good to see you,</small><strong>{profile.displayName}</strong></span>
        <ChevronDown aria-hidden="true" />
      </Link>

      {!viewer ? <section className={styles.railPanel}>
        <h2 className="display-type">Happening now</h2>
        <div className={styles.topicList}>
          {trendingTopics.map((topic) => (
            <Link className={styles.topicRow} href={`/explore?topic=${encodeURIComponent(topic.label)}`} key={topic.label}>
              <span className={`${styles.topicIcon} ${styles[topic.icon]}`}><TopicIcon icon={topic.icon} /></span>
              <span><strong>{topic.label}</strong><small>{topic.count}</small></span>
              <ChevronRight aria-hidden="true" />
            </Link>
          ))}
          <Link className={styles.exploreTopics} href="/explore">
            <strong>Explore more topics</strong><ChevronRight aria-hidden="true" />
          </Link>
        </div>
      </section> : null}

      <section className={styles.railPanel}>
        <h2 className="display-type">Your space</h2>
        <div className={styles.spaceRow}>
          <VenetianMask aria-hidden="true" />
          <span><strong><i className={preferences.anonymousByDefault ? "" : styles.inactiveStatus} />Anonymous mode: {preferences.anonymousByDefault ? "on" : "off"}</strong><small>New spills {preferences.anonymousByDefault ? "start with your identity hidden" : "start with your username shown"}.</small></span>
        </div>
        <Link className={styles.spaceRow} href="/community-rules">
          <FileText aria-hidden="true" />
          <span><strong>Community rules</strong><small>Keep it kind, real, and respectful</small></span>
        </Link>
        <Link className={styles.spaceRow} href="/settings">
          <SlidersHorizontal aria-hidden="true" />
          <span><strong>Tune your feed</strong><small>Choose what you see (and don’t)</small></span>
        </Link>
      </section>

      <div className={styles.rightMessage} aria-hidden="true">
        <p>real people<br />brighter conversations</p><span />
      </div>
    </aside>
  );
}

function MobileHeader() {
  const { unreadActivityCount } = useSpill();
  return (
    <header className={styles.mobileHeader}>
      <SpillBrand className={styles.mobileBrand} href="/feed" />
      <div>
        <Link href="/explore" aria-label="Search"><Search aria-hidden="true" /></Link>
        <Link className={styles.mobileActivity} href="/activity" aria-label={`Activity${unreadActivityCount ? `, ${unreadActivityCount} unread` : ""}`}>
          <Bell aria-hidden="true" />
          {unreadActivityCount ? <i className={styles.notificationDot}>{unreadActivityCount}</i> : null}
        </Link>
      </div>
    </header>
  );
}

function BottomNav() {
  const { openComposer, unreadActivityCount } = useSpill();

  return (
    <nav className={styles.bottomNav} aria-label="Mobile navigation">
      <NavLink compact item={mobileNavItems[0]} unreadActivityCount={unreadActivityCount} />
      <NavLink compact item={mobileNavItems[1]} unreadActivityCount={unreadActivityCount} />
      <button className={styles.createMobile} type="button" onClick={openComposer} aria-label="Create a spill">
        <Plus aria-hidden="true" />
      </button>
      <NavLink compact item={mobileNavItems[2]} unreadActivityCount={unreadActivityCount} />
      <NavLink compact item={mobileNavItems[3]} unreadActivityCount={unreadActivityCount} />
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { notice, storageError } = useSpill();

  return (
    <div className={styles.shell}>
      <LeftRail />
      <div className={styles.centerColumn}>
        <MobileHeader />
        <main className={styles.main}>{children}</main>
      </div>
      <RightRail />
      <BottomNav />
      <ComposerModal />
      <div className={`${styles.toast} ${notice || storageError ? styles.toastVisible : ""}`} role="status" aria-live="polite">
        {notice || storageError}
      </div>
    </div>
  );
}


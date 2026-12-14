import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Logo } from '@/components/logo'
import { LogOutButton, RailNav, UserCard, useLogOut } from '@/components/rail-nav'

// Logged in, from `md`: the leaf-green rail down the left of every page.
// Loaded on demand, like the mobile bar: logged-out pages never fetch it.
export default function Rail() {
  const { t } = useTranslation()
  const onLogOut = useLogOut()
  return (
    <header
      data-slot="rail"
      className="fixed inset-y-0 left-0 z-30 flex w-rail flex-col gap-10 bg-sidebar px-4 py-6 text-sidebar-foreground"
    >
      <Link to="/workflows" className="self-start rounded-xl px-2.5 text-sidebar-accent">
        <Logo name={t('app.name')} />
      </Link>
      <RailNav />
      <div className="mt-auto flex flex-col gap-4 border-t border-sidebar-border pt-5">
        <UserCard />
        <LanguageSwitcher className="px-3.5" />
        <LogOutButton onLogOut={onLogOut} />
      </div>
    </header>
  )
}

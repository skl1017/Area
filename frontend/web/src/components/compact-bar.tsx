// Logged in, below `md`: a leaf-green bar; the rail folds into a sheet.
// Loaded on demand: desktop users never fetch the sheet.
import { Link } from '@tanstack/react-router'
import { MenuIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Logo } from '@/components/logo'
import { LogOutButton, RailNav, UserCard, useLogOut } from '@/components/rail-nav'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'

export default function CompactBar() {
  const { t } = useTranslation()
  const onLogOut = useLogOut()
  const [open, setOpen] = useState(false)
  return (
    <header
      data-slot="rail"
      className="sticky top-0 z-30 flex h-16 items-center justify-between bg-sidebar px-4 text-sidebar-foreground"
    >
      <Link to="/workflows" className="rounded-xl text-sidebar-accent">
        <Logo name={t('app.name')} />
      </Link>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('nav.menu')}
            className="text-sidebar-foreground hover:bg-sidebar-border hover:text-sidebar-foreground"
          >
            <MenuIcon aria-hidden="true" />
          </Button>
        </SheetTrigger>
        <SheetContent
          side="left"
          data-slot="rail"
          className="w-72 gap-8 border-none bg-sidebar p-5 text-sidebar-foreground"
        >
          <SheetHeader className="p-0">
            <SheetTitle className="text-sidebar-accent">
              <Logo name={t('app.name')} />
            </SheetTitle>
            <SheetDescription className="sr-only">{t('nav.label')}</SheetDescription>
          </SheetHeader>
          <RailNav onNavigate={() => setOpen(false)} />
          <div className="mt-auto flex flex-col gap-4 border-t border-sidebar-border pt-5">
            <UserCard />
            <LanguageSwitcher className="px-3.5" />
            <LogOutButton
              onLogOut={() => {
                setOpen(false)
                onLogOut()
              }}
            />
          </div>
        </SheetContent>
      </Sheet>
    </header>
  )
}

import type { ComponentProps } from 'react';
import type { IconComponent } from 'reicon-react/createIcon';
import { cn } from '../../lib/cn.ts';

export { Archive } from 'reicon-react/icons/Archive';
export { ArchiveUp } from 'reicon-react/icons/ArchiveUp';
export { ArrowLeft } from 'reicon-react/icons/ArrowLeft';
export { ArrowUp } from 'reicon-react/icons/ArrowUp';
export { ArrowUpRight } from 'reicon-react/icons/ArrowUpRight';
export { ChartBar } from 'reicon-react/icons/ChartBar';
export { Check } from 'reicon-react/icons/Check';
export { ChevronDown } from 'reicon-react/icons/ChevronDown';
export { ChevronRight } from 'reicon-react/icons/ChevronRight';
export { ChevronUp } from 'reicon-react/icons/ChevronUp';
export { Clock } from 'reicon-react/icons/Clock';
export { Copy } from 'reicon-react/icons/Copy';
export { Cpu } from 'reicon-react/icons/Cpu';
export { DocumentText } from 'reicon-react/icons/DocumentText';
export { Edit } from 'reicon-react/icons/Edit';
export { Export } from 'reicon-react/icons/Export';
export { Globe } from 'reicon-react/icons/Globe';
export { HelpCircle } from 'reicon-react/icons/HelpCircle';
export { History } from 'reicon-react/icons/History';
export { Image } from 'reicon-react/icons/Image';
export { Layers } from 'reicon-react/icons/Layers';
export { Pause } from 'reicon-react/icons/Pause';
export { Plug } from 'reicon-react/icons/Plug';
export { Plus } from 'reicon-react/icons/Plus';
export { Refresh } from 'reicon-react/icons/Refresh';
export { RotateLeft } from 'reicon-react/icons/RotateLeft';
export { Search } from 'reicon-react/icons/Search';
export { Settings } from 'reicon-react/icons/Settings';
export { SidebarLeft } from 'reicon-react/icons/SidebarLeft';
export { Stop } from 'reicon-react/icons/Stop';
export { Trash } from 'reicon-react/icons/Trash';
export { User } from 'reicon-react/icons/User';
export { X } from 'reicon-react/icons/X';

export function AppIcon({
  icon: Icon,
  className,
  ...props
}: {
  icon: IconComponent;
} & Omit<ComponentProps<'span'>, 'children'>) {
  return (
    <span {...props} className={cn('ui-icon', className)} aria-hidden="true">
      <Icon size={18} strokeWidth={1.5} />
    </span>
  );
}

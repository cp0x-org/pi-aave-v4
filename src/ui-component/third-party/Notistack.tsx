import { ReactNode } from 'react';

// third party
import { SnackbarProvider } from 'notistack';

// assets
import { IconCircleCheck, IconSquareRoundedX, IconInfoCircle, IconAlertTriangle } from '@tabler/icons-react';

// ===========================|| SNACKBAR - NOTISTACK ||=========================== //

export default function Notistack({ children }: { children: ReactNode }) {
  const iconSX = { marginRight: 8, fontSize: '1.15rem' };

  return (
    <SnackbarProvider
      maxSnack={3}
      iconVariant={{
        success: <IconCircleCheck style={iconSX} />,
        error: <IconSquareRoundedX style={iconSX} />,
        warning: <IconAlertTriangle style={iconSX} />,
        info: <IconInfoCircle style={iconSX} />
      }}
    >
      {children}
    </SnackbarProvider>
  );
}

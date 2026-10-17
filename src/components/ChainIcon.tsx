import { Avatar, AvatarProps, Tooltip } from '@mui/material';
import Box, { BoxProps } from '@mui/material/Box';
import { useState } from 'react';
import { getChainName } from 'utils/chains';

interface ChainIconProps extends BoxProps {
  chainId: number;
  showName?: boolean;
  size?: number;
  avatarProps?: AvatarProps;
}

/** Chain logos that are shipped as SVG instead of PNG. */
const CHAIN_ICON_EXT: Record<number, string> = {};

/** Local chain logo from /chains/<chainId>.(png|svg); falls back to a letter avatar. */
export const ChainIcon = ({ chainId, showName = false, size = 24, avatarProps, ...boxProps }: ChainIconProps) => {
  const [failed, setFailed] = useState(false);
  if (!chainId) return null;
  const name = getChainName(chainId);
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }} {...boxProps}>
      <Tooltip title={name} arrow>
        <Avatar
          alt={name}
          src={failed ? undefined : `/chains/${chainId}.${CHAIN_ICON_EXT[chainId] ?? 'png'}`}
          imgProps={{ onError: () => setFailed(true) }}
          sx={{ width: size, height: size, fontSize: size / 2, bgcolor: failed ? undefined : 'transparent', ...avatarProps?.sx }}
          {...avatarProps}
        >
          {name.slice(0, 1).toUpperCase()}
        </Avatar>
      </Tooltip>
      {showName && name}
    </Box>
  );
};

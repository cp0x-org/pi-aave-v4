import Box, { BoxProps } from '@mui/material/Box';
import { Avatar, AvatarProps } from '@mui/material';
import { useState } from 'react';

interface TokenIconProps extends BoxProps {
  symbol: string;
  size?: number;
  avatarProps?: AvatarProps;
}

/** Local token logo from /tokens/<symbol>.png (same artwork as pro.aave.com, bundled; no CDN at runtime); falls back to a letter avatar. */
export const TokenIcon = ({ symbol, size = 36, avatarProps, ...boxProps }: TokenIconProps) => {
  const [failed, setFailed] = useState(false);
  if (!symbol) return null;
  // icon files are lowercase so lookups work on case-sensitive hosts (IPFS, Linux)
  const src = `/tokens/${symbol.toLowerCase()}.png`;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }} {...boxProps}>
      {failed ? (
        <Avatar alt={`${symbol} icon`} sx={{ width: size, height: size, fontSize: size * 0.38, ...avatarProps?.sx }} {...avatarProps}>
          {symbol.slice(0, 2).toUpperCase()}
        </Avatar>
      ) : (
        <Avatar
          alt={`${symbol} icon`}
          src={src}
          imgProps={{ onError: () => setFailed(true), loading: 'lazy' }}
          sx={{ width: size, height: size, bgcolor: 'transparent', ...avatarProps?.sx }}
          {...avatarProps}
        />
      )}
    </Box>
  );
};

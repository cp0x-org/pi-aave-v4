import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, FormControlLabel, Switch, Typography, useTheme } from '@mui/material';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { formatUnits } from 'viem';
import { useAccount, useBalance, useSwitchChain } from 'wagmi';
import { CustomInput } from 'components/CustomInput';
import { TokenIcon } from 'components/TokenIcon';
import { CHAINS, getChainInfo, type ChainInfo, type SupportedChainId } from 'config/chains';
import { assetDisplay } from 'config/names';
import { getDeployment, type SpokeConfig } from 'config/deployments';
import type { SpokeUserData } from 'hooks/useUserPositions';
import { useViewAddress } from 'hooks/useWatchAddress';
import type { SpokeMarket } from 'protocol/types';
import { computeAccount } from 'protocol/math/account';
import { accountInputs, simulate, type SimAction } from 'protocol/math/simulate';
import { amountToUsd, WAD } from 'protocol/math/units';
import { buildTxPlan, type ActionKind } from 'protocol/writes';
import { formatAmount, formatUsd } from 'utils/format';
import { parseAmount, sanitizeAmountInput } from 'utils/amount';
import { actionLimit, maxLeavesInterest, sendsWholePosition } from './limits';
import TxStepper from './TxStepper';
import { useTxRunner } from './useTxRunner';

const TITLES: Record<ActionKind, { title: string; subtitle: string; cta: string }> = {
  supply: { title: 'Deposit', subtitle: 'Amount to deposit:', cta: 'Deposit' },
  withdraw: { title: 'Withdraw', subtitle: 'Amount to withdraw:', cta: 'Withdraw' },
  borrow: { title: 'Borrow', subtitle: 'Amount to borrow:', cta: 'Borrow' },
  repay: { title: 'Repay', subtitle: 'Amount to repay:', cta: 'Repay' },
  collateral: { title: 'Collateral', subtitle: '', cta: 'Update' }
};

interface Props {
  chainId: SupportedChainId;
  spoke: SpokeConfig;
  market: SpokeMarket;
  kind: Exclude<ActionKind, 'collateral'>;
  entry?: SpokeUserData;
  onPendingChange?: (action: SimAction | undefined) => void;
}

/** Amount form for supply / withdraw / borrow / repay with limits, HF preview and the transaction stepper. */
export default function ActionForm({ chainId, spoke, market, kind, entry, onPendingChange }: Props) {
  const theme = useTheme();
  const { address: viewAddress, isConnected } = useViewAddress();
  const { chainId: walletChainId } = useAccount();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { openConnectModal } = useConnectModal();
  const [input, setInput] = useState('');
  const [isMax, setIsMax] = useState(false);
  const [maxWhole, setMaxWhole] = useState(false);
  const [useNative, setUseNative] = useState(true);
  const runner = useTxRunner(
    chainId,
    viewAddress,
    spoke.address,
    kind + ':' + market.reserve.reserveId,
    [input, isMax, useNative].join(':')
  );

  const cleared = useRef(runner.applied?.hash);
  useEffect(() => {
    if (!runner.applied || runner.busy || cleared.current === runner.applied.hash) return;
    cleared.current = runner.applied.hash;
    if (runner.applied.draft === runner.draft) {
      setInput('');
      setIsMax(false);
    }
  }, [runner.applied, runner.busy, runner.draft]);

  const chain = CHAINS[chainId];
  const dep = getDeployment(chainId)!;
  const display = assetDisplay(chainId, market.reserve.underlying, market.symbol);
  const isWrappedNative = display.isWrappedNative;
  const { data: nativeBal } = useBalance({ address: viewAddress, chainId, query: { enabled: !!viewAddress && isWrappedNative } });
  const nativeBalance = nativeBal?.value ?? 0n;

  const userReserve = entry?.positions.reserves.find((r) => r.reserveId === market.reserve.reserveId);
  const account = useMemo(() => (entry ? computeAccount(accountInputs(entry.markets, entry.positions)) : undefined), [entry]);
  const gasToken = (CHAINS[chainId] as ChainInfo).gasToken;
  const gasTokenReserve = gasToken && gasToken.address.toLowerCase() === market.reserve.underlying.toLowerCase() ? gasToken.reserve : 0n;
  const limit = actionLimit({ kind, market, userReserve, account, useNative, isWrappedNative, gasTokenReserve, nativeBalance });
  const decimals = market.reserve.decimals;
  const amount = parseAmount(input, decimals);
  const whole = sendsWholePosition(kind, isMax && maxWhole, limit, amount);
  const effectiveAmount = whole ? limit.max : amount;
  const symbol = isWrappedNative ? (useNative ? chain.nativeSymbol : market.symbol) : display.symbol;

  useEffect(() => {
    setInput('');
    setIsMax(false);
  }, [kind, chainId, viewAddress, market.spoke, market.reserve.reserveId]);

  useEffect(() => {
    setInput('');
    setIsMax(false);
  }, [viewAddress, chainId, useNative]);

  const pending = useMemo<SimAction | undefined>(
    () => (effectiveAmount && effectiveAmount > 0n ? { type: kind, reserveId: market.reserve.reserveId, amount: effectiveAmount } : undefined),
    [effectiveAmount, kind, market.reserve.reserveId]
  );
  useEffect(() => {
    onPendingChange?.(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.amount, pending?.type]);

  const sim = useMemo(() => (entry && pending ? simulate(entry.markets, entry.positions, pending) : undefined), [entry, pending]);
  const hfBlocked = !!sim && sim.after.totalDebtValueRay > 0n && sim.after.healthFactor < WAD;

  const setPercent = (pct: number) => {
    const v = (limit.max * BigInt(pct)) / 100n;
    setInput(formatUnits(v, decimals));
    setIsMax(pct === 100);
    setMaxWhole(pct === 100 && limit.wholeOnMax);
  };
  const onInput = (raw: string) => {
    setInput(sanitizeAmountInput(raw));
    setIsMax(false);
  };

  // ---- button state ----
  let cta = TITLES[kind].cta;
  let disabled = false;
  let onClick: () => void = () => {};
  if (runner.busy) {
    cta = 'Processing…';
    disabled = true;
  } else if (runner.pending || runner.refreshFailed) {
    cta = runner.refreshFailed ? 'Retry position refresh' : 'Check transaction status';
    onClick = runner.check;
  } else if (!isConnected) {
    cta = viewAddress ? 'Read-only: connect a wallet' : 'Connect wallet';
    onClick = () => openConnectModal?.();
    disabled = !openConnectModal;
  } else if (walletChainId !== chainId) {
    cta = `Switch to ${getChainInfo(chainId)?.name}`;
    onClick = () => switchChain({ chainId });
    disabled = switching;
  } else if (limit.blocked) {
    cta = limit.blocked;
    disabled = true;
  } else if (!amount || amount <= 0n) {
    cta = 'Enter an amount';
    disabled = true;
  } else if (effectiveAmount! > limit.max) {
    cta = kind === 'supply' || kind === 'repay' ? `Insufficient ${symbol} balance` : `Exceeds ${limit.label.toLowerCase()}`;
    disabled = true;
  } else if (hfBlocked) {
    cta = 'Health factor would drop below 1';
    disabled = true;
  } else {
    const plan = buildTxPlan({
      kind,
      market,
      user: viewAddress!,
      amount: effectiveAmount!,
      max: whole,
      useNative: isWrappedNative && useNative,
      nativeTokenGateway: dep.nativeTokenGateway,
      userReserve,
      gatewayApproved: entry?.positions.gatewayApproved,
      enableCollateralAfterSupply:
        kind === 'supply' &&
        market.dynamic.collateralFactor > 0n &&
        !!userReserve &&
        userReserve.supplied === 0n &&
        !userReserve.usingAsCollateral
    });
    cta = plan.steps.length > 1 ? `${plan.steps[0].label} → ${TITLES[kind].cta}` : TITLES[kind].cta;
    onClick = async () => {
      const summary = TITLES[kind].cta + ' ' + formatUnits(amount, decimals) + ' ' + symbol + (isMax ? ' (Max)' : '');
      const outcome = await runner.run({ ...plan, summary });
      if (outcome === 'done') {
        setInput('');
        setIsMax(false);
      }
    };
  }

  return (
    <Box>
      <Box
        sx={{
          width: '100%',
          p: '0 20px',
          border: '1px solid',
          borderRadius: '12px',
          borderColor: theme.palette.grey[800],
          backgroundColor: theme.palette.background.paper,
          zIndex: 2,
          position: 'relative'
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 2, mb: 1 }}>
          <Box>
            <Typography variant="body2" fontWeight="bold">
              {TITLES[kind].title}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {TITLES[kind].subtitle}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', pr: 1 }}>
            <TokenIcon symbol={display.symbol} size={40} />
            <Typography fontWeight="bold" variant="body2">
              {symbol}
            </Typography>
          </Box>
        </Box>
        <CustomInput
          type="text"
          fullWidth
          value={input}
          onChange={(e) => onInput(e.target.value)}
          placeholder="0"
          inputProps={{ inputMode: 'decimal', 'aria-label': 'amount' }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1, mb: 1.5 }}>
          {amount && amount > 0n ? formatUsd(amountToUsd(amount, decimals, market.price)) : ' '}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
          {[25, 50, 75, 100].map((pct) => (
            <Button
              key={pct}
              variant="outlined"
              size="small"
              onClick={() => setPercent(pct)}
              disabled={limit.max === 0n}
              sx={{
                flex: 1,
                bgcolor: isMax && pct === 100 ? theme.palette.secondary.main : 'transparent',
                color: isMax && pct === 100 ? theme.palette.background.paper : 'inherit'
              }}
            >
              {pct === 100 ? 'Max' : `${pct}%`}
            </Button>
          ))}
        </Box>
      </Box>

      <Box
        sx={{
          width: '100%',
          p: '25px 20px',
          border: '1px solid',
          borderTop: 'none',
          borderBottomLeftRadius: '12px',
          borderBottomRightRadius: '12px',
          borderColor: theme.palette.grey[800],
          mt: '-25px'
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 1 }}>
          <Typography variant="body1">{limit.label}:</Typography>
          <Typography variant="body1">
            {formatAmount(limit.max, decimals, { compact: false })} {symbol}
          </Typography>
        </Box>
        {isWrappedNative && (
          <FormControlLabel
            sx={{ mt: 1 }}
            control={<Switch size="small" checked={!useNative} onChange={(e) => setUseNative(!e.target.checked)} />}
            label={
              <Typography variant="body2">
                Use {market.symbol} (ERC-20) instead of native {chain.nativeSymbol}
              </Typography>
            }
          />
        )}
        {kind === 'withdraw' && userReserve?.usingAsCollateral && account && account.totalDebtValueRay > 0n && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            Max keeps the health factor above 1.01 since this asset backs your debt.
          </Typography>
        )}
        {maxLeavesInterest(kind, isMax, limit, amount) && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            Your wallet covers the debt but not the interest that accrues until the transaction is mined: a tiny remainder may stay.
          </Typography>
        )}
        {kind === 'borrow' && account && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            Limited by your borrowing power (HF ≥ 1.01), hub liquidity and the market borrow cap.
          </Typography>
        )}
        {runner.state.failed && runner.state.steps.some((s) => s.error) && (
          <Alert severity="error" sx={{ mt: 1.5 }} onClose={runner.reset}>
            {runner.state.steps.find((s) => s.error)?.error}
          </Alert>
        )}
        <Button
          variant="contained"
          color="primary"
          onClick={onClick}
          disabled={disabled}
          sx={{ height: 54, width: '100%', mt: 2.5, fontSize: 17, fontWeight: 700 }}
        >
          {cta}
        </Button>
        <TxStepper state={runner.state} chainId={chainId} />
      </Box>
    </Box>
  );
}

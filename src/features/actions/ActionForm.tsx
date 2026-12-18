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
import { reserveTotalDebt } from 'protocol/math/account';
import { repayment, simulate, type SimAction } from 'protocol/math/simulate';
import { amountToUsd } from 'protocol/math/units';
import { buildTxPlan, type ActionKind } from 'protocol/writes';
import { formatAmount, formatUsd } from 'utils/format';
import { parseAmount, sanitizeAmountInput } from 'utils/amount';
import { actionLimit, requiredHealthFactor, firstCollateralSupply, repaymentQuote } from './limits';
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
  onLockChange: (locked: boolean) => void;
  onPendingChange?: (action: SimAction | undefined) => void;
}

/** Amount form for supply / withdraw / borrow / repay with limits, HF preview and the transaction stepper. */
export default function ActionForm({ chainId, spoke, market: displayed, kind, entry, onPendingChange, onLockChange }: Props) {
  const market = entry?.markets.find((m) => m.reserve.reserveId === displayed.reserve.reserveId) ?? displayed;
  const theme = useTheme();
  const { address: viewAddress, isConnected } = useViewAddress();
  const { chainId: walletChainId } = useAccount();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { openConnectModal } = useConnectModal();
  const [input, setInput] = useState('');
  const [isMax, setIsMax] = useState(false);
  const [maxWhole, setMaxWhole] = useState(false);
  const [exactDebt, setExactDebt] = useState(false);
  const [useNative, setUseNative] = useState(true);
  const runner = useTxRunner(
    chainId,
    viewAddress,
    spoke.address,
    kind + ':' + market.reserve.reserveId,
    [input, isMax, useNative, isMax && maxWhole].join(':')
  );

  const locked = runner.busy || runner.pending || runner.refreshFailed;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [onLockChange, locked]);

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
  const account = entry?.positions.account;
  const gasToken = (CHAINS[chainId] as ChainInfo).gasToken;
  const gasTokenReserve = gasToken && gasToken.address.toLowerCase() === market.reserve.underlying.toLowerCase() ? gasToken.reserve : 0n;
  const limit = useMemo(
    () => actionLimit({ kind, market, userReserve, account, context: entry, useNative, isWrappedNative, gasTokenReserve, nativeBalance }),
    [kind, market, userReserve, account, entry, useNative, isWrappedNative, gasTokenReserve, nativeBalance]
  );
  const decimals = market.reserve.decimals;
  const amount = parseAmount(input, decimals);
  const whole = kind === 'repay' && isMax && maxWhole;
  const quote = kind === 'repay' && amount ? repaymentQuote(limit, amount, whole) : undefined;
  const debt = userReserve ? reserveTotalDebt(userReserve.position.drawnShares, market.hub.drawnIndex, userReserve.premiumDebtRay) : 0n;
  const effectiveAmount = whole && !quote?.blocked ? debt : amount;
  const restored =
    kind === 'repay' && amount && userReserve && !whole
      ? repayment(userReserve.position.drawnShares, market.hub.drawnIndex, userReserve.premiumDebtRay, amount)
      : undefined;
  const symbol = isWrappedNative ? (useNative ? chain.nativeSymbol : market.symbol) : display.symbol;

  useEffect(() => {
    setInput('');
    setIsMax(false);
  }, [kind, chainId, viewAddress, market.spoke, market.reserve.reserveId]);

  useEffect(() => {
    setInput('');
    setIsMax(false);
  }, [viewAddress, chainId, useNative]);

  const activateCollateral = kind === 'supply' && !!userReserve && firstCollateralSupply(market, userReserve);
  // An ERC-20 supply still needs a second, independently rejectable signature.
  const atomicCollateral = activateCollateral && isWrappedNative && useNative;
  const pending = useMemo<SimAction | undefined>(
    () =>
      effectiveAmount && effectiveAmount > 0n
        ? { type: kind, reserveId: market.reserve.reserveId, amount: effectiveAmount, enable: atomicCollateral }
        : undefined,
    [effectiveAmount, kind, market.reserve.reserveId, atomicCollateral]
  );
  useEffect(() => {
    onPendingChange?.(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.amount, pending?.type, pending?.enable, pending?.reserveId]);

  const sim = useMemo(() => (entry && pending ? simulate(entry.markets, entry.positions, pending) : undefined), [entry, pending]);
  const minimum = requiredHealthFactor(kind, userReserve?.usingAsCollateral);
  const hfBlocked = !!minimum && !!sim && sim.after.totalDebtValueRay > 0n && sim.after.healthFactor < minimum;

  const setPercent = (pct: number) => {
    const v = (limit.max * BigInt(pct)) / 100n;
    setInput(formatUnits(v, decimals));
    setIsMax(pct === 100);
    setMaxWhole(pct === 100 && limit.wholeOnMax);
    setExactDebt(pct === 100 && limit.coversDebt === true && !limit.wholeOnMax);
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
  } else if (!entry || !userReserve) {
    cta = 'Waiting for position data';
    disabled = true;
  } else if (limit.blocked) {
    cta = limit.blocked;
    disabled = true;
  } else if (!amount || amount <= 0n) {
    cta = 'Enter an amount';
    disabled = true;
  } else if (quote?.blocked) {
    cta = quote.blocked;
    disabled = true;
  } else if (restored?.ineffective) {
    cta = 'Amount too small to reduce principal';
    disabled = true;
  } else if (effectiveAmount! > limit.max) {
    cta = kind === 'supply' || kind === 'repay' ? `Insufficient ${symbol} balance` : `Exceeds ${limit.label.toLowerCase()}`;
    disabled = true;
  } else if (hfBlocked) {
    cta = 'Health factor would drop below 1.01';
    disabled = true;
  } else {
    const plan = buildTxPlan({
      kind,
      market,
      user: viewAddress!,
      amount,
      max: whole,
      useNative: isWrappedNative && useNative,
      nativeTokenGateway: dep.nativeTokenGateway,
      userReserve,
      gatewayApproved: entry?.positions.gatewayApproved,
      enableCollateralAfterSupply: activateCollateral
    });
    cta = plan.steps.length > 1 ? `${plan.steps[0].label} → ${TITLES[kind].cta}` : TITLES[kind].cta;
    onClick = async () => {
      const summary =
        TITLES[kind].cta +
        ' ' +
        formatUnits(amount, decimals) +
        ' ' +
        symbol +
        (whole && quote ? ' (up to ' + formatUnits(quote.cap, decimals) + ' ' + symbol + ')' : isMax ? ' (Max)' : '');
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
          p: 2,
          borderRadius: 'var(--r-control)',
          bgcolor: 'var(--surface2)'
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 1 }}>
          <Box>
            <Typography variant="body2" fontWeight="bold">
              {TITLES[kind].title}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {TITLES[kind].subtitle}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 0, overflowWrap: 'anywhere' }}>
            <TokenIcon symbol={display.symbol} size={40} />
            <Typography fontWeight="bold" variant="body2">
              {symbol}
            </Typography>
          </Box>
        </Box>
        <CustomInput
          type="text"
          fullWidth
          disabled={locked}
          value={input}
          onChange={(e) => onInput(e.target.value)}
          placeholder="0"
          inputProps={{ inputMode: 'decimal', 'aria-label': 'amount' }}
          sx={{
            '& .MuiInputBase-input': {
              boxSizing: 'border-box',
              fontWeight: 600,
              fontSize: 'clamp(16px, 4.2vw, 24px)',
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: 'var(--t-amount-tracking)',
              lineHeight: 'var(--lh-default)',
              padding: '12px 14px',
              height: 'auto',
              minWidth: '14ch',
              maxWidth: '100%',
              width: '100%',
              '@supports (field-sizing: content)': { fieldSizing: 'content', width: 'auto' }
            }
          }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5, px: 1.75 }}>
          {amount && amount > 0n ? formatUsd(amountToUsd(amount, decimals, market.price)) : ' '}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {[25, 50, 75, 100].map((pct) => (
            <Button
              key={pct}
              variant="outlined"
              size="small"
              onClick={() => setPercent(pct)}
              disabled={locked || limit.max === 0n}
              sx={{
                flex: '1 1 0',
                minWidth: 0,
                px: 1,
                bgcolor: isMax && pct === 100 ? theme.palette.primary.light : 'var(--surface3)',
                color: isMax && pct === 100 ? 'text.primary' : 'text.secondary'
              }}
            >
              {pct === 100 ? 'Max' : `${pct}%`}
            </Button>
          ))}
        </Box>
      </Box>

      <Box sx={{ pt: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, overflowWrap: 'anywhere' }}>
          <Typography variant="body1">{limit.label}:</Typography>
          <Typography variant="body1" sx={{ textAlign: 'right' }}>
            {formatAmount(limit.max, decimals, { compact: false })} {symbol}
          </Typography>
        </Box>
        {isWrappedNative && (
          <FormControlLabel
            sx={{ mt: 1 }}
            control={<Switch disabled={locked} size="small" checked={!useNative} onChange={(e) => setUseNative(!e.target.checked)} />}
            label={
              <Typography variant="body2">
                Use {market.symbol} (ERC-20) instead of native {chain.nativeSymbol}
              </Typography>
            }
          />
        )}
        {kind === 'withdraw' && userReserve?.usingAsCollateral && account && account.totalDebtValueRay > 0n && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            The withdrawal limit targets a health factor of at least 1.01 at the latest check. Prices can change before confirmation.
          </Typography>
        )}
        {whole && quote && (
          <Typography variant="caption" display="block" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
            Current debt: {formatUnits(debt, decimals)} {symbol}. Maximum payment: {formatUnits(quote.cap, decimals)} {symbol} including
            interest.
            {isWrappedNative && useNative ? ' The gateway refunds any excess.' : ''}
          </Typography>
        )}
        {restored?.ineffective && (
          <Typography variant="caption" display="block" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
            {restored.premium > 0n
              ? 'Pay only the premium of ' + formatUnits(restored.premium, decimals) + ' ' + symbol + ' or increase the amount. '
              : ''}
            To reduce principal, pay at least {formatUnits(restored.premium + restored.minimumPrincipal, decimals)} {symbol}.
          </Typography>
        )}
        {kind === 'repay' && runner.applied && !runner.busy && !runner.refreshFailed && userReserve && (
          <Typography variant="caption" display="block" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
            Remaining debt: {formatUnits(debt, decimals)} {symbol}
          </Typography>
        )}
        {kind === 'repay' && isMax && exactDebt && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            This payment is limited to the amount shown. Accrued interest may leave a small balance.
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
          sx={{ minHeight: 54, width: '100%', mt: 2.5, fontSize: 'var(--t-nav-size)', fontWeight: 600 }}
        >
          {cta}
        </Button>
        {runner.state.steps.length > 1 && runner.busy && (
          <Typography display="block" variant="caption">
            Fees for later steps are provisional. Each step is checked again before signing.
          </Typography>
        )}
        <TxStepper state={runner.state} chainId={chainId} />
      </Box>
    </Box>
  );
}

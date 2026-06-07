'use client';
import React, { createContext, useContext, useState, ReactNode, useEffect, useCallback, useRef } from 'react';
import { translations } from '../translations';
import { fetchExchangeRates, convertCurrencyLive, formatPriceWithCurrency, SUPPORTED_CURRENCIES } from '../lib/currency-service';

type LanguageCode = 'EN' | 'FR' | 'ES' | 'DE' | 'ZH';

interface CurrencyInfo {
    code: string;
    symbol: string;
}

interface LanguageContextType {
    language: LanguageCode;
    setLanguage: (lang: LanguageCode) => void;
    currency: CurrencyInfo;
    setCurrency: (currency: CurrencyInfo) => void;
    t: (key: string) => string;
    convertPrice: (amount: number, fromCurrency: string) => Promise<number>;
    formatPrice: (amount: number, fromCurrency?: string) => Promise<string>;
    isLoadingRates: boolean;
    refreshRates: () => Promise<void>;
    ratesError: string | null;
    usingLiveRates: boolean;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

// Country to language/currency mapping
const geoMap: Record<string, { lang: LanguageCode; currency: { code: string; symbol: string } }> = {
    'NG': { lang: 'EN', currency: { code: 'NGN', symbol: '₦' } },
    'GB': { lang: 'EN', currency: { code: 'GBP', symbol: '£' } },
    'US': { lang: 'EN', currency: { code: 'USD', symbol: '$' } },
    'FR': { lang: 'FR', currency: { code: 'EUR', symbol: '€' } },
    'ES': { lang: 'ES', currency: { code: 'EUR', symbol: '€' } },
    'DE': { lang: 'DE', currency: { code: 'EUR', symbol: '€' } },
    'CN': { lang: 'ZH', currency: { code: 'CNY', symbol: '¥' } },
    'CA': { lang: 'EN', currency: { code: 'CAD', symbol: 'C$' } },
    'AU': { lang: 'EN', currency: { code: 'AUD', symbol: 'A$' } },
    'JP': { lang: 'EN', currency: { code: 'JPY', symbol: '¥' } },
    'ZA': { lang: 'EN', currency: { code: 'ZAR', symbol: 'R' } },
    'KE': { lang: 'EN', currency: { code: 'KES', symbol: 'KSh' } },
};

const CURRENCY_SYMBOLS: Record<string, string> = {
    'GBP': '£',
    'NGN': '₦',
    'USD': '$',
    'EUR': '€',
    'CAD': 'C$',
    'AUD': 'A$',
    'JPY': '¥',
    'CNY': '¥',
    'ZAR': 'R',
    'KES': 'KSh',
};

export const LanguageProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [language, setLanguageState] = useState<LanguageCode>('EN');
    const [currency, setCurrencyState] = useState<CurrencyInfo>({ code: 'GBP', symbol: '£' });
    const [hasInitialized, setHasInitialized] = useState(false);
    const [isLoadingRates, setIsLoadingRates] = useState(false);
    const [ratesError, setRatesError] = useState<string | null>(null);
    const [usingLiveRates, setUsingLiveRates] = useState(true);
    const hasInitializedRef = useRef(false);

    const setLanguage = (lang: LanguageCode) => {
        setLanguageState(lang);
        localStorage.setItem('eb_pref_lang', lang);
    };

    const setCurrency = (curr: CurrencyInfo) => {
        setCurrencyState(curr);
        localStorage.setItem('eb_pref_curr', JSON.stringify({ code: curr.code, symbol: curr.symbol }));
    };

    const refreshRates = useCallback(async () => {
        setIsLoadingRates(true);
        setRatesError(null);
        try {
            await fetchExchangeRates(currency.code);
            setUsingLiveRates(true);
            console.log('✅ Rates refreshed successfully');
        } catch (error) {
            console.error('Failed to refresh rates:', error);
        } finally {
            setIsLoadingRates(false);
        }
    }, [currency.code]);

    const convertPrice = useCallback(async (amount: number, fromCurrency: string): Promise<number> => {
        if (fromCurrency === currency.code) return amount;
        if (amount === 0 || isNaN(amount)) return 0;
        try {
            const { convertedAmount } = await convertCurrencyLive(amount, fromCurrency, currency.code);
            return convertedAmount;
        } catch (error) {
            console.error('Currency conversion failed:', error);
            throw new Error(`Unable to convert currency: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }, [currency.code]);

    const formatPrice = useCallback(async (amount: number, fromCurrency?: string): Promise<string> => {
        try {
            let finalAmount = amount;
            let displayCurrency = currency.code;

            if (fromCurrency && fromCurrency !== currency.code) {
                finalAmount = await convertPrice(amount, fromCurrency);
                displayCurrency = currency.code;
            }

            return formatPriceWithCurrency(finalAmount, displayCurrency);
        } catch (error) {
            const fallbackSymbol = fromCurrency ? (CURRENCY_SYMBOLS[fromCurrency] || fromCurrency) : currency.symbol;
            return `${fallbackSymbol}${amount.toLocaleString()}`;
        }
    }, [currency, convertPrice]);

    // Single backend call: detects country from request IP AND returns full rate map.
    // Replaces the 3 external IP APIs that were previously called from the browser.
    const detectAndLoadRates = useCallback(async (): Promise<{ currency: CurrencyInfo; lang?: LanguageCode } | null> => {
        const API_URL = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:3001';
        try {
            const response = await fetch(`${API_URL}/currency/detect`, {
                method: 'GET',
                cache: 'no-cache',
            });
            if (!response.ok) throw new Error(`Backend detect failed: ${response.status}`);
            const data = await response.json();
            console.log(`✅ Geo + rates loaded from backend. Country: ${data.country}, Currency: ${data.detectedCurrency?.code}`);

            if (data.detectedCurrency) {
                // Also derive the language from the geoMap if we have a country
                const lang = data.country && geoMap[data.country] ? geoMap[data.country].lang : 'EN';
                return { currency: data.detectedCurrency, lang };
            }
            return null;
        } catch (err) {
            console.warn('Backend geo-detect failed, using default currency:', err);
            return null;
        }
    }, []);

    useEffect(() => {
        const initSettings = async () => {
            if (hasInitializedRef.current) return;
            hasInitializedRef.current = true;

            const savedLang = localStorage.getItem('eb_pref_lang') as LanguageCode;
            const savedCurr = localStorage.getItem('eb_pref_curr');

            if (savedLang && savedCurr) {
                try {
                    const parsedCurr = JSON.parse(savedCurr);
                    setLanguageState(savedLang);
                    setCurrencyState({ code: parsedCurr.code, symbol: parsedCurr.symbol });
                    setHasInitialized(true);
                    // Warm the backend cache silently (no external API hit if server already cached)
                    try { await fetchExchangeRates(parsedCurr.code); } catch { /* silent */ }
                    return;
                } catch (e) {
                    console.error('Failed to parse saved currency:', e);
                }
            }

            // One backend call: detects country from IP + seeds the rate cache on the server
            const detected = await detectAndLoadRates();

            if (detected?.currency) {
                setCurrencyState(detected.currency);
                if (detected.lang) setLanguageState(detected.lang);
                console.log(`[Init] Currency set to ${detected.currency.code} from geo-detection`);
            } else {
                setLanguageState('EN');
                setCurrencyState({ code: 'GBP', symbol: '£' });
                console.log('[Init] No geo data, defaulting to GBP');
            }

            setHasInitialized(true);
        };

        initSettings();

        // Refresh rates every 6 hours (aligns with server-side cache TTL)
        const interval = setInterval(() => {
            refreshRates().catch(error => {
                console.error('Scheduled rate refresh failed:', error);
            });
        }, 6 * 60 * 60 * 1000);

        return () => clearInterval(interval);
    }, [refreshRates, detectAndLoadRates]);

    const t = (key: string) => {
        const keys = key.split('.');
        let value: any = translations[language];
        if (!value) return key;
        for (const k of keys) {
            if (value && value[k] !== undefined) value = value[k];
            else return key;
        }
        return typeof value === 'string' ? value : key;
    };

    return (
        <LanguageContext.Provider value={{ 
            language, setLanguage, currency, setCurrency, t,
            convertPrice, formatPrice, isLoadingRates, refreshRates, ratesError, usingLiveRates
        }}>
            {hasInitialized ? (
                children
            ) : (
                <div className="fixed inset-0 bg-white z-[999] flex items-center justify-center">
                    <div className="w-10 h-10 border-4 border-blue-50 border-t-[#33a8da] rounded-full animate-spin"></div>
                </div>
            )}
        </LanguageContext.Provider>
    );
};

export const useLanguage = () => {
    const context = useContext(LanguageContext);
    if (context === undefined) throw new Error('useLanguage must be used within a LanguageProvider');
    return context;
};
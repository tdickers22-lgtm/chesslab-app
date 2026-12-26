declare const __CHESSLAB_SITE__: boolean | undefined;
export const SITE: boolean = typeof __CHESSLAB_SITE__ !== 'undefined' && !!__CHESSLAB_SITE__;

export const HERE = SITE ? 'in this browser' : 'on this computer';
export const ENGINE_NAME = SITE ? 'Stockfish 19' : 'Stockfish 18';

export const APP_PAGE = 'https://github.com/tdickers22-lgtm/chesslab-app';

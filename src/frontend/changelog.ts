// Every release, newest first. When you ship, add an entry at the top: VERSION follows it, Settings → Updates
// shows it, and feedback is tagged with it. Big new things bump the first number, everything else the second.
export type Release = { version: string; date: string; title: string; changes: string[] }

export const RELEASES: Release[] = [
  {
    version: '2.5', date: '2026-12-27', title: 'Second review fixes',
    changes: [
      'Accounts, cloud saves, friends, leagues and online play work on the published site again',
      'Refreshing during a match keeps the minute instead of starting again',
      'Auction: the winner\'s money drops as soon as a player is sold; choosing a player says "Lot 1" too',
      '"Skip to full time" sits under the scoreboard',
      'On phones Kicko\'s first tip no longer covers Play, and the menu has Log in / Create account',
      '"Spin for pick order" sits beside the player names, so it fits on a laptop screen',
      'Sharing gives XP once you share or save the image; the card is shorter, with no empty middle',
      'Logging out of a name on this device clears its XP and level',
      'The player list says "Rating" and "in this position"; birth year counts every arrow press',
      'Bigger home-page mode buttons, the cookie question first for keyboard users, and a proper "page not found" page',
    ],
  },
  {
    version: '2.4', date: '2026-12-24', title: 'Review fixes',
    changes: [
      'Team of Winners: every club plays in the same league, and rival clubs meet in finals, so only one can lift each trophy',
      'The menu opens on the first click',
      'A finished game no longer shows up as "Game in progress"',
      'Tactics open on your own team; the computer\'s tactics are locked',
      'Online lobbies and games keep up even when the live connection drops',
      'Clearer sign-up: its own heading, live username rules, no dead Google / Microsoft buttons, plain reset-email errors',
      'Daily: a Try again button, and guests are told why they need an account',
      'Small phones fit the header; the cookie banner is solid; Settings no longer covers game screens',
      'Labels in front of player faces, two toasts at most, tips wait while a pop-up is open',
      'Auction lots are "Lot 3", 5-a-side winners build "the best team", leagues count 365 days',
    ],
  },
  {
    version: '2.3', date: '2026-11-25', title: 'Safer and fuller',
    changes: [
      'Fewer intro screens, and a "No more tips" button on Kicko\'s tips',
      'The home page stops flipping modes while you point at it or once you\'ve touched it',
      'Team of Winners: setup talks about clubs, not knockouts; the wheel is quicker and a tap skips it; a hint to save your best players for the XI',
      'On phones the Settings button no longer covers game screens (it is in the menu at the top right)',
      'Inviting a friend or league-mate to an online game works again',
      'Game and league codes can no longer be guessed: too many wrong tries and you wait a few minutes',
      'Leagues stay at 30 players, however people are added',
      'Online moves from other players are checked more strictly before your game uses them',
      'More up-to-date player ratings in Team of Winners',
      '73 more legends in All-Time XI, mostly holding midfielders and cult heroes from around the world',
    ],
  },
  {
    version: '2.2', date: '2026-11-22', title: 'Real football',
    changes: [
      'Matches look like football: players move with the play, drift out of shape and get back',
      'Free kicks show the wall, penalties clear the box, corners fill it, shootouts wait in the centre circle',
      'Cards are realistic: about 3-4 yellows a game, a red only now and then, never more than one in small-sided games',
      'Auction redone: take turns to put a player up, then bid or pass, with your max bid and a how-it-works guide on screen',
      'Team of Winners uses up-to-date player ratings, and you can change your line-up between seasons',
      'Faces match the real players much better, and 69 more full-backs, wing-backs and wide midfielders in All-Time XI',
      'The Steal card explains exactly what you take and what you give up',
    ],
  },
  {
    version: '2.1', date: '2026-11-19', title: 'Locked down',
    changes: [
      'The Daily is checked by the server: no fake scores, and no peeking at answers',
      'Keep me logged in, or log in just for this visit on a shared computer',
      'Your progress is saved with your account and follows you to any device',
      'Recovery codes in case you lose the phone with your two-step codes',
      'Online games: only players can join the live channel, and reactions can\'t be faked',
      'Results need a real game, and the same players count six times a day at most',
      'Usernames can\'t copy someone else\'s or pretend to be the team',
    ],
  },
  {
    version: '2.0', date: '2026-11-18', title: 'A new Daily every day',
    changes: [
      'The Daily changes game each day: Daily Draft, Mystery Legend, The Grid or Four Fours',
      'Every Daily scores out of 9, so your streak and the table carry on',
      'Vote at the end: should today’s game be a main game?',
      'The pick order stays the same for every position, no more snaking',
    ],
  },
  {
    version: '1.8', date: '2026-11-17', title: 'Messages from the team',
    changes: [
      'Replies to your feedback pop up in your game',
      'Each account has its own progress and saved games, even on a shared device',
      'Forgot password? Get a link to set a new one',
      'Three password tries, then a short wait',
      'Owner tools for the people who run the game',
    ],
  },
  {
    version: '1.7', date: '2026-11-17', title: 'Feedback and colours',
    changes: [
      'Send feedback from the menu, your profile or Settings',
      'Every colour theme checked so all text stays readable',
      'This updates timeline',
      'Settings tabs and the Daily Draft pill fit small screens',
    ],
  },
  {
    version: '1.6', date: '2026-11-17', title: 'Safer accounts',
    changes: [
      'Two-step login with an authenticator app',
      'A short wait after five wrong passwords',
      'Tighter database rules: only you see your own games',
      'Play the offline version from a shared link',
    ],
  },
  {
    version: '1.5', date: '2026-11-17', title: 'Faster loading',
    changes: ['Lighter photos', 'Screens load when you open them', 'A smaller download overall'],
  },
  {
    version: '1.4', date: '2026-11-17', title: 'The F logo',
    changes: ['The new F logo', 'Account menu', "Kicko's tips on every screen", 'Loading placeholders', 'Better on phones', 'Cookie choice'],
  },
  {
    version: '1.3', date: '2026-11-16', title: 'The Final Whistle',
    changes: ['A new name', 'Meet Kicko, the referee panda', 'New login and welcome', 'Leagues with your mates', 'Privacy policy and terms'],
  },
  {
    version: '1.2', date: '2026-11-14', title: 'Link lines',
    changes: ['Link lines between players who click', 'Daily Draft chip', 'Livelier matches with more detail', 'Roomier layout'],
  },
  {
    version: '1.1', date: '2026-11-12', title: 'Daily Draft',
    changes: ['A new Daily Draft puzzle every day', 'XP, levels and achievements', 'Play against the computer', 'Swipe between modes'],
  },
  {
    version: '1.0', date: '2026-11-11', title: 'Team of Winners',
    changes: ['Mode 5: Team of Winners', 'Spin the competition wheel', 'A three-season career'],
  },
  {
    version: '0.3', date: '2026-11-10', title: 'Chaos cards',
    changes: ['Chaos cards for every player', 'World Cup cards', 'Music and sound settings', 'Share cards, rematches and reactions', 'Seasons'],
  },
  {
    version: '0.2', date: '2026-11-09', title: 'Colour lab',
    changes: ['18 colour themes to unlock', 'Loading states'],
  },
  {
    version: '0.1', date: '2026-11-03', title: 'Kick-off',
    changes: ['Draft your all-time XI', 'Online play with friends'],
  },
]

export const VERSION = RELEASES[0].version

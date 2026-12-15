#![no_std]
//! Safelight: sell an encrypted photo against the blurry preview the buyer saw.
//!
//! The photo is cut into square RGB tiles. Each Merkle leaf commits to a tile's
//! ciphertext, its preview pixel (the tile's average colour) and the hash of its
//! own tile key. Two checks follow from that:
//!
//! 1. Before paying, the buyer picks any tiles and the seller opens them by handing
//!    over their tile keys. This happens off-chain, after the root is fixed.
//! 2. After the seller reveals the master key, one tile whose key or average colour
//!    does not match its leaf proves the fraud, and the buyer is refunded.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, Bytes, BytesN, Env, Vec,
};

const CHANNELS: u32 = 3;
const HASH_LEN: u32 = 32;
const LEAF_TAG: u8 = 0;
const NODE_TAG: u8 = 1;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    WrongState = 2,
    BadTerms = 3,
    WrongKey = 4,
    TooLate = 5,
    TooEarly = 6,
    BadTile = 7,
    NotCommitted = 8,
    TileIsHonest = 9,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum State {
    Listed,
    Paid,
    Revealed,
    Refunded,
    Settled,
}

/// Everything both sides agree to. Fixed once listed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    pub seller: Address,
    pub buyer: Address,
    pub token: Address,
    pub price: i128,
    /// Merkle root over (index, preview pixel, tile key hash, encrypted tile).
    pub root: BytesN<32>,
    pub key_hash: BytesN<32>,
    pub tiles: u32,
    /// Tile width and height in pixels.
    pub side: u32,
    /// Seconds the seller has to reveal the key after payment.
    pub reveal_window: u64,
    /// Seconds the buyer has to prove a bad tile after the reveal.
    pub dispute_window: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sale {
    pub terms: Terms,
    pub state: State,
    pub deadline: u64,
    pub key: Option<BytesN<32>>,
}

#[contracttype]
enum Key {
    Next,
    Sale(u64),
}

#[contract]
pub struct Safelight;

#[contractimpl]
impl Safelight {
    pub fn list(env: Env, terms: Terms) -> Result<u64, Error> {
        terms.seller.require_auth();
        if terms.price <= 0
            || terms.tiles == 0
            || terms.side == 0
            || terms.reveal_window == 0
            || terms.dispute_window == 0
            || terms.seller == terms.buyer
        {
            return Err(Error::BadTerms);
        }
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap_or(0);
        env.storage().instance().set(&Key::Next, &(id + 1));
        save(&env, id, &Sale { terms, state: State::Listed, deadline: 0, key: None });
        Ok(id)
    }

    /// Buyer locks the price. Check every leaf against the root before calling.
    pub fn pay(env: Env, id: u64) -> Result<(), Error> {
        let mut sale = load(&env, id, State::Listed)?;
        sale.terms.buyer.require_auth();
        sale.state = State::Paid;
        sale.deadline = after(&env, sale.terms.reveal_window)?;
        save(&env, id, &sale);
        token::Client::new(&env, &sale.terms.token).transfer(
            &sale.terms.buyer,
            &env.current_contract_address(),
            &sale.terms.price,
        );
        Ok(())
    }

    /// Seller publishes the key. The money stays locked for the dispute window.
    pub fn reveal(env: Env, id: u64, key: BytesN<32>) -> Result<(), Error> {
        let mut sale = load(&env, id, State::Paid)?;
        sale.terms.seller.require_auth();
        if env.ledger().timestamp() > sale.deadline {
            return Err(Error::TooLate);
        }
        let hash: BytesN<32> = env.crypto().sha256(&key.clone().into()).into();
        if hash != sale.terms.key_hash {
            return Err(Error::WrongKey);
        }
        sale.state = State::Revealed;
        sale.deadline = after(&env, sale.terms.dispute_window)?;
        sale.key = Some(key);
        save(&env, id, &sale);
        Ok(())
    }

    /// The seller never revealed the key: the buyer takes the money back.
    pub fn reclaim(env: Env, id: u64) -> Result<(), Error> {
        let sale = load(&env, id, State::Paid)?;
        if env.ledger().timestamp() <= sale.deadline {
            return Err(Error::TooEarly);
        }
        finish(&env, id, sale, State::Refunded)
    }

    /// Prove that one committed tile does not match its preview pixel, or that the
    /// revealed master key does not produce the tile key it was committed with.
    /// Anyone may submit the proof; the refund always goes to the buyer.
    pub fn dispute(
        env: Env,
        id: u64,
        index: u32,
        preview: BytesN<3>,
        tile_key_hash: BytesN<32>,
        cipher: Bytes,
        path: Vec<BytesN<32>>,
    ) -> Result<(), Error> {
        let sale = load(&env, id, State::Revealed)?;
        if env.ledger().timestamp() > sale.deadline {
            return Err(Error::TooLate);
        }
        let pixels = sale.terms.side.checked_mul(sale.terms.side).ok_or(Error::BadTile)?;
        if index >= sale.terms.tiles || Some(cipher.len()) != pixels.checked_mul(CHANNELS) {
            return Err(Error::BadTile);
        }
        if merkle_root(&env, index, &preview, &tile_key_hash, &cipher, &path) != sale.terms.root {
            return Err(Error::NotCommitted);
        }
        let key = sale.key.clone().ok_or(Error::WrongState)?;
        let tile_key = derive_tile_key(&env, &key, index);
        let opened: BytesN<32> = env.crypto().sha256(&tile_key.clone().into()).into();
        if opened == tile_key_hash
            && average(&env, &tile_key, &cipher, pixels) == preview.to_array()
        {
            return Err(Error::TileIsHonest);
        }
        finish(&env, id, sale, State::Refunded)
    }

    /// No valid dispute arrived in time: the seller is paid.
    pub fn settle(env: Env, id: u64) -> Result<(), Error> {
        let sale = load(&env, id, State::Revealed)?;
        if env.ledger().timestamp() <= sale.deadline {
            return Err(Error::TooEarly);
        }
        finish(&env, id, sale, State::Settled)
    }

    pub fn sale(env: Env, id: u64) -> Result<Sale, Error> {
        env.storage().persistent().get(&Key::Sale(id)).ok_or(Error::NotFound)
    }
}

fn after(env: &Env, window: u64) -> Result<u64, Error> {
    env.ledger().timestamp().checked_add(window).ok_or(Error::BadTerms)
}

fn load(env: &Env, id: u64, expected: State) -> Result<Sale, Error> {
    let sale: Sale = env.storage().persistent().get(&Key::Sale(id)).ok_or(Error::NotFound)?;
    if sale.state != expected {
        return Err(Error::WrongState);
    }
    Ok(sale)
}

fn save(env: &Env, id: u64, sale: &Sale) {
    let key = Key::Sale(id);
    // Only top up storage when it would lapse before both windows end. One ledger per
    // second is a safe over-estimate. Anything older is archived, never lost: the next
    // call restores it. Always asking for the maximum cost 80 XLM on the first listing.
    let seconds = sale.terms.reveal_window.saturating_add(sale.terms.dispute_window);
    let ttl = u32::try_from(seconds).unwrap_or(u32::MAX).min(env.storage().max_ttl());
    env.storage().persistent().set(&key, sale);
    env.storage().persistent().extend_ttl(&key, ttl, ttl);
    env.storage().instance().extend_ttl(ttl, ttl);
}

/// Close the sale first, then move the money once.
fn finish(env: &Env, id: u64, mut sale: Sale, state: State) -> Result<(), Error> {
    sale.state = state;
    save(env, id, &sale);
    let to = if state == State::Settled { &sale.terms.seller } else { &sale.terms.buyer };
    token::Client::new(env, &sale.terms.token).transfer(
        &env.current_contract_address(),
        to,
        &sale.terms.price,
    );
    Ok(())
}

fn merkle_root(
    env: &Env,
    index: u32,
    preview: &BytesN<3>,
    tile_key_hash: &BytesN<32>,
    cipher: &Bytes,
    path: &Vec<BytesN<32>>,
) -> BytesN<32> {
    let mut leaf = Bytes::from_array(env, &[LEAF_TAG]);
    leaf.extend_from_array(&index.to_be_bytes());
    leaf.extend_from_array(&preview.to_array());
    leaf.extend_from_array(&tile_key_hash.to_array());
    leaf.append(cipher);
    let mut node: BytesN<32> = env.crypto().sha256(&leaf).into();
    let mut position = index;
    for sibling in path.iter() {
        let (left, right) = if position & 1 == 0 { (node, sibling) } else { (sibling, node) };
        let mut pair = Bytes::from_array(env, &[NODE_TAG]);
        pair.extend_from_array(&left.to_array());
        pair.extend_from_array(&right.to_array());
        node = env.crypto().sha256(&pair).into();
        position >>= 1;
    }
    node
}

/// Opening one tile key reveals nothing about the master key or other tiles.
fn derive_tile_key(env: &Env, key: &BytesN<32>, index: u32) -> BytesN<32> {
    let mut seed = Bytes::from_array(env, &key.to_array());
    seed.extend_from_array(&index.to_be_bytes());
    env.crypto().sha256(&seed).into()
}

/// Decrypt the tile (SHA-256 in counter mode) and return its average colour.
fn average(env: &Env, tile_key: &BytesN<32>, cipher: &Bytes, pixels: u32) -> [u8; 3] {
    let mut sums = [0u64; CHANNELS as usize];
    let mut offset = 0u32;
    let mut counter = 0u32;
    while offset < cipher.len() {
        let end = cipher.len().min(offset + HASH_LEN);
        let size = (end - offset) as usize;
        let mut seed = Bytes::from_array(env, &tile_key.to_array());
        seed.extend_from_array(&counter.to_be_bytes());
        let stream = env.crypto().sha256(&seed).to_array();
        let mut block = [0u8; HASH_LEN as usize];
        cipher.slice(offset..end).copy_into_slice(&mut block[..size]);
        for i in 0..size {
            sums[(offset as usize + i) % CHANNELS as usize] += (block[i] ^ stream[i]) as u64;
        }
        offset = end;
        counter += 1;
    }
    sums.map(|s| (s / pixels as u64) as u8)
}

//! Runs against the compiled WASM, with fixtures sealed by tools/seal.py.
use safelight::{Error, SafelightClient, State, Terms};
use serde_json::Value;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, Vec,
};

const PRICE: i128 = 250_0000000;
const REVEAL: u64 = 3_600;
const DISPUTE: u64 = 86_400;

fn unhex(v: &Value) -> std::vec::Vec<u8> {
    let s = v.as_str().unwrap();
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn fixture(name: &str) -> Value {
    let p = format!("{}/../testvectors/contract/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).expect("run tools/make_contract_fixtures.sh first")).unwrap()
}

struct Case<'a> {
    env: Env,
    f: Value,
    c: SafelightClient<'a>,
    t: TokenClient<'a>,
    seller: Address,
    buyer: Address,
    id: u64,
}
impl Case<'_> {
    fn b32(&self, v: &Value) -> BytesN<32> {
        BytesN::from_array(&self.env, &unhex(v).try_into().unwrap())
    }
    fn args(&self, i: usize) -> (BytesN<3>, BytesN<32>, Bytes, Vec<BytesN<32>>) {
        let t = &self.f["tiles"][i];
        let mut path = Vec::new(&self.env);
        t["path"].as_array().unwrap().iter().for_each(|p| path.push_back(self.b32(p)));
        (
            BytesN::from_array(&self.env, &unhex(&t["preview"]).try_into().unwrap()),
            self.b32(&t["key_hash"]),
            Bytes::from_slice(&self.env, &unhex(&t["cipher"])),
            path,
        )
    }
    fn dispute(&self, i: usize) -> Result<(), Error> {
        let (p, k, c, path) = self.args(i);
        self.c.try_dispute(&self.id, &(i as u32), &p, &k, &c, &path).map(|_| ()).map_err(|e| e.unwrap())
    }
    fn reveal(&self) {
        self.c.reveal(&self.id, &self.b32(&self.f["key"]));
    }
    fn skip(&self, s: u64) {
        self.env.ledger().with_mut(|l| l.timestamp += s);
    }
    /// (seller, buyer, contract)
    fn money(&self) -> (i128, i128, i128) {
        (self.t.balance(&self.seller), self.t.balance(&self.buyer), self.t.balance(&self.c.address))
    }
}

fn paid(name: &str) -> Case<'static> {
    let env = Env::default();
    env.mock_all_auths();
    let f = fixture(name);
    let wasm = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/target/wasm32v1-none/release/safelight.wasm")).unwrap();
    let c = SafelightClient::new(&env, &env.register(wasm.as_slice(), ()));
    let token = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let (seller, buyer) = (Address::generate(&env), Address::generate(&env));
    StellarAssetClient::new(&env, &token).mint(&buyer, &PRICE);
    let t = TokenClient::new(&env, &token);
    let mut case = Case { env, f, c, t, seller, buyer, id: 0 };
    let key = Bytes::from_slice(&case.env, &unhex(&case.f["key"]));
    case.id = case.c.list(&Terms {
        seller: case.seller.clone(),
        buyer: case.buyer.clone(),
        token,
        price: PRICE,
        root: case.b32(&case.f["root"]),
        key_hash: case.env.crypto().sha256(&key).into(),
        tiles: case.f["tiles"].as_array().unwrap().len() as u32,
        side: case.f["side"].as_u64().unwrap() as u32,
        reveal_window: REVEAL,
        dispute_window: DISPUTE,
    });
    case.c.pay(&case.id);
    assert_eq!(case.money(), (0, 0, PRICE));
    case
}

#[test]
fn wrong_photo_is_refunded() {
    let s = paid("swap_16");
    s.reveal();
    let bad = s.f["bad"][0].as_u64().unwrap() as usize;
    assert_eq!(s.dispute(bad), Ok(()));
    assert_eq!(s.money(), (0, PRICE, 0));
    assert_eq!(s.c.sale(&s.id).state, State::Refunded);
    // No second refund, and the seller can no longer collect.
    assert_eq!(s.dispute(bad), Err(Error::WrongState));
    s.skip(DISPUTE + 1);
    assert_eq!(s.c.try_settle(&s.id), Err(Ok(Error::WrongState)));
}

#[test]
fn every_tile_of_an_honest_photo_survives_dispute() {
    let s = paid("honest_16");
    s.reveal();
    let n = s.f["tiles"].as_array().unwrap().len();
    for i in 0..n {
        assert_eq!(s.dispute(i), Err(Error::TileIsHonest), "tile {i}");
    }
    assert_eq!(s.c.try_settle(&s.id), Err(Ok(Error::TooEarly)));
    s.skip(DISPUTE + 1);
    s.c.settle(&s.id);
    assert_eq!(s.money(), (PRICE, 0, 0));
}

#[test]
fn buyer_cannot_forge_a_bad_tile() {
    let s = paid("honest_16");
    s.reveal();
    let (p, k, c, path) = s.args(5);
    let go = |i: u32, p: &BytesN<3>, c: &Bytes, path: &Vec<BytesN<32>>| s.c.try_dispute(&s.id, &i, p, &k, c, path).unwrap_err().unwrap();
    let mut c2 = c.clone();
    c2.set(0, c.get(0).unwrap() ^ 1);
    assert_eq!(go(5, &p, &c2, &path), Error::NotCommitted);
    let mut q = p.to_array();
    q[0] ^= 1;
    assert_eq!(go(5, &BytesN::from_array(&s.env, &q), &c, &path), Error::NotCommitted);
    assert_eq!(go(4, &p, &c, &path), Error::NotCommitted);
    assert_eq!(go(5, &p, &c.slice(0..c.len() - 3), &path), Error::BadTile);
    let n = s.f["tiles"].as_array().unwrap().len() as u32;
    assert_eq!(go(n, &p, &c, &path), Error::BadTile);
    assert_eq!(go(5, &p, &c, &path.slice(0..path.len() - 1)), Error::NotCommitted);
    // Claiming a different tile key hash is not in the committed leaf either.
    let fake = s.b32(&s.f["root"]);
    assert_eq!(s.c.try_dispute(&s.id, &5, &p, &fake, &c, &path), Err(Ok(Error::NotCommitted)));
    assert_eq!(s.money(), (0, 0, PRICE));
}

#[test]
fn silent_seller_means_money_back() {
    let s = paid("honest_16");
    assert_eq!(s.c.try_reclaim(&s.id), Err(Ok(Error::TooEarly)));
    s.skip(REVEAL + 1);
    assert_eq!(s.c.try_reveal(&s.id, &s.b32(&s.f["key"])), Err(Ok(Error::TooLate)));
    s.c.reclaim(&s.id);
    assert_eq!(s.money(), (0, PRICE, 0));
}

#[test]
fn wrong_key_is_rejected_and_late_dispute_fails() {
    let s = paid("swap_16");
    assert_eq!(s.c.try_reveal(&s.id, &s.b32(&s.f["root"])), Err(Ok(Error::WrongKey)));
    s.reveal();
    assert_eq!(s.c.try_reclaim(&s.id), Err(Ok(Error::WrongState)));
    s.skip(DISPUTE + 1);
    assert_eq!(s.dispute(s.f["bad"][0].as_u64().unwrap() as usize), Err(Error::TooLate));
}

#[test]
fn scrambled_tiles_pass_on_chain_so_the_buyer_must_sample_first() {
    let s = paid("noise_16");
    s.reveal();
    assert_eq!(s.f["bad"].as_array().unwrap().len(), 0);
    assert_eq!(s.dispute(0), Err(Error::TileIsHonest));
}

#[test]
fn cost_by_tile_size() {
    for side in [8, 16, 32] {
        let s = paid(&format!("swap_{side}"));
        s.reveal();
        let bad = s.f["bad"][0].as_u64().unwrap() as usize;
        let (_, _, c, path) = s.args(bad);
        s.dispute(bad).unwrap();
        let r = s.env.cost_estimate().resources();
        println!("COST side={side} tiles={} proof_bytes={} instructions={} mem={} write_bytes={}",
            s.f["tiles"].as_array().unwrap().len(), c.len() + path.len() * 32, r.instructions, r.mem_bytes, r.write_bytes);
    }
}

#[test]
fn only_the_named_parties_can_act() {
    let s = paid("honest_16");
    let key = s.b32(&s.f["key"]);
    let terms = s.c.sale(&s.id).terms;
    let second = s.c.list(&terms);
    s.env.set_auths(&[]); // no signatures from here on
    assert!(s.c.try_list(&terms).is_err());
    assert!(s.c.try_pay(&second).is_err());
    assert!(s.c.try_reveal(&s.id, &key).is_err());
    assert_eq!(s.c.sale(&s.id).state, State::Paid);
    assert_eq!(s.c.sale(&second).state, State::Listed);
    assert_eq!(s.money(), (0, 0, PRICE));
}

#[test]
fn opening_samples_with_keys_the_master_key_does_not_produce_is_refunded() {
    let s = paid("rogue_16");
    s.reveal();
    assert_eq!(s.dispute(7), Ok(()));
    assert_eq!(s.money(), (0, PRICE, 0));
}

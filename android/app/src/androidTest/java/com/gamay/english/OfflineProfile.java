package com.gamay.english;

// Instrumentation only. Exercise the existing offline login path without real accounts or server calls.
final class OfflineProfile {
    static final String SEED =
        "localStorage.setItem('english:native-api-origin-v1','https://127.0.0.1:1');"
        + "localStorage.setItem('english:last-user-profile-v1',JSON.stringify({id:'ci-learner',username:'CI',role:'member',allowedMenus:[]}));";
}

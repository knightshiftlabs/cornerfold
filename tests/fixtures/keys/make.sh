#!/bin/sh
# Makes the key files the tests sign with. They are good for nothing else: the password is "secret123", and everyone has it.
# Needs OpenSSL 3 with its legacy provider. They last a hundred years, so that the tests do.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/ca.key" -out "$T/ca.crt" -days 36500 -subj "/CN=Test Root CA/O=Cornerfold Tests/C=IN" -addext "basicConstraints=critical,CA:TRUE"
printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,nonRepudiation\nsubjectKeyIdentifier=hash\n' > "$T/ext"
one() { # name, then how the key is made
  n=$1; shift
  openssl req "$@" -nodes -keyout "$T/$n.key" -out "$T/$n.csr" -subj "/C=IN/O=Cornerfold Tests/CN=Asha Rao ($n)/emailAddress=asha@example.org"
  openssl x509 -req -in "$T/$n.csr" -CA "$T/ca.crt" -CAkey "$T/ca.key" -CAcreateserial -days 36500 -out "$T/$n.crt" -extfile "$T/ext"
}
one rsa -newkey rsa:2048
one p256 -newkey ec -pkeyopt ec_paramgen_curve:P-256
one p384 -newkey ec -pkeyopt ec_paramgen_curve:P-384
pack() { # file, key, password, then how it is locked
  f=$1; k=$2; p=$3; shift 3
  openssl pkcs12 -export -inkey "$T/$k.key" -in "$T/$k.crt" -certfile "$T/ca.crt" -passout "pass:$p" -out "$f.p12" "$@"
}
pack modern rsa secret123 -name "Asha Rao"
pack legacy rsa secret123 -legacy
pack windows rsa secret123 -legacy -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
pack rc2 rsa secret123 -legacy -keypbe PBE-SHA1-RC2-128 -certpbe PBE-SHA1-RC2-128
pack sha512 rsa secret123 -macalg sha512 -keypbe AES-128-CBC -certpbe AES-192-CBC
pack open rsa ""
pack words rsa "pässwörd ₹"
pack p256 p256 secret123
pack p384 p384 secret123
openssl pkcs12 -export -nokeys -in "$T/rsa.crt" -passout pass:secret123 -out nokey.p12
rm -rf "$T"

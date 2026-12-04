#! /usr/bin/bash

app=$1
env=$2

if [[ -z $1 ]]; then
  app="web"
fi

if [[ -z $2 ]]; then
  env="local"
fi

if [[ "$env" == "local" ]]; then
    # Local username/password backend (Go). See local-auth-server/README.md
    (cd local-auth-server && go run .) &
fi

cd app
npm start
